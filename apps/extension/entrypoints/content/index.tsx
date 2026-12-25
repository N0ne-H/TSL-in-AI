import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import {
  BUILTIN_GLOSSARY,
  TermMatcher,
  detectAiPageDensity,
  isAiSite,
  type TermEntry,
  type UserSettings,
} from '@tsl-in-ai/core';
import { SitePromptToast } from '@tsl-in-ai/ui';
import { browser, type Browser } from 'wxt/browser';
import { ReadingOverlay } from '../../components/ReadingOverlay';
import {
  PageAnnotator,
  TERM_SPAN_CLASS,
  collectVisibleSampleText,
  isPlainTextDocument,
} from '../../utils/domAnnotator';
import type { ExtensionStatePayload, MessageResponse } from '../../utils/messaging';
import { extractGoogleDriveFileId, isAdobeAcrobatWebUrl } from '../../utils/pdfSource';
import './style.css';

const NON_PDF_TITLE_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|mp4|mov|zip|rar|docx?|xlsx?|pptx?|csv)(?:\s|$|-)/i;

function isDriveOrAcrobatHost(host: string): boolean {
  return (
    host === 'drive.google.com' ||
    host === 'acrobat.adobe.com' ||
    host.endsWith('.acrobat.adobe.com') ||
    host === 'documentcloud.adobe.com' ||
    host.endsWith('.documentcloud.adobe.com')
  );
}

function sendRuntimeMessage<T>(msg: unknown): Promise<MessageResponse<T>> {
  return browser.runtime.sendMessage(msg) as Promise<MessageResponse<T>>;
}

function mergeEntries(cachedTerms: Record<string, TermEntry>): Map<string, TermEntry> {
  const map = new Map<string, TermEntry>();
  for (const item of [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)]) {
    map.set(item.id, item);
  }
  return map;
}

interface ContentAppProps {
  initialState: ExtensionStatePayload;
}

const ContentApp: React.FC<ContentAppProps> = ({ initialState }) => {
  const hostname = window.location.hostname.trim().toLowerCase();

  const [settings, setSettings] = useState<UserSettings>(initialState.settings);
  const [masteredIds, setMasteredIds] = useState<string[]>(initialState.masteredIds);
  const [cachedTerms, setCachedTerms] = useState<Record<string, TermEntry>>(
    initialState.cachedTerms,
  );
  const [sessionEnabled, setSessionEnabled] = useState(false);
  const [promptInfo, setPromptInfo] = useState<{ visible: boolean; termCount: number }>({
    visible: false,
    termCount: 0,
  });
  const [promptDismissed, setPromptDismissed] = useState(false);
  const [pdfPrompt, setPdfPrompt] = useState<{
    mode: 'drive' | 'adobe';
    url: string;
  } | null>(null);
  const [dismissedPdfUrls, setDismissedPdfUrls] = useState<string[]>([]);

  const annotatorRef = useRef<PageAnnotator | null>(null);
  const onDriveOrAcrobat = useMemo(() => isDriveOrAcrobatHost(hostname), [hostname]);

  const dismissedPdfUrlsRef = useRef(dismissedPdfUrls);
  dismissedPdfUrlsRef.current = dismissedPdfUrls;

  // Lightweight URL watcher only on Google Drive / Adobe Acrobat Web (handles SPA navigation).
  useEffect(() => {
    if (!onDriveOrAcrobat) {
      setPdfPrompt(null);
      return;
    }

    const evaluate = () => {
      const currentUrl = window.location.href;
      if (dismissedPdfUrlsRef.current.includes(currentUrl)) {
        setPdfPrompt(null);
        return;
      }

      const driveRef = extractGoogleDriveFileId(currentUrl);
      if (driveRef) {
        if (NON_PDF_TITLE_EXT_RE.test(document.title)) {
          setPdfPrompt(null);
          return;
        }
        setPdfPrompt((prev) =>
          prev?.mode === 'drive' && prev.url === currentUrl
            ? prev
            : { mode: 'drive', url: currentUrl },
        );
        return;
      }

      if (isAdobeAcrobatWebUrl(currentUrl)) {
        setPdfPrompt((prev) =>
          prev?.mode === 'adobe' && prev.url === currentUrl
            ? prev
            : { mode: 'adobe', url: currentUrl },
        );
        return;
      }

      setPdfPrompt(null);
    };

    evaluate();
    const timer = window.setInterval(evaluate, 1000);
    window.addEventListener('popstate', evaluate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('popstate', evaluate);
    };
  }, [onDriveOrAcrobat, dismissedPdfUrls]);

  const entriesMap = useMemo(() => mergeEntries(cachedTerms), [cachedTerms]);
  const fullMatcher = useMemo(
    () => new TermMatcher(Array.from(entriesMap.values())),
    [entriesMap],
  );
  const annotationMatcher = useMemo(
    () => new TermMatcher(Array.from(entriesMap.values()), masteredIds),
    [entriesMap, masteredIds],
  );

  const isLocalFile = window.location.protocol === 'file:';
  const allowRootPre = useMemo(() => isPlainTextDocument(document), []);
  const isWhitelisted = useMemo(() => isAiSite(hostname, settings), [hostname, settings]);
  const isBlocked = useMemo(
    () =>
      isLocalFile
        ? settings.siteBlocklist.includes('local-file')
        : settings.siteBlocklist.some((domain) => {
            const clean = domain.trim().toLowerCase();
            return clean && (hostname === clean || hostname.endsWith(`.${clean}`));
          }),
    [hostname, isLocalFile, settings.siteBlocklist],
  );
  const activeOnSite = isLocalFile
    ? (settings.enableOnLocalFiles && !isBlocked) || sessionEnabled
    : isWhitelisted || sessionEnabled;

  const fullMatcherRef = useRef(fullMatcher);
  fullMatcherRef.current = fullMatcher;

  // Live sync settings, mastered terms, and cached terms across tabs without reload.
  useEffect(() => {
    const handleStorageChange = (
      changes: Record<string, Browser.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName !== 'local') return;
      if (changes.tsl_settings?.newValue) {
        setSettings(changes.tsl_settings.newValue as UserSettings);
      }
      if (changes.tsl_mastered_ids) {
        const next = changes.tsl_mastered_ids.newValue;
        setMasteredIds(Array.isArray(next) ? next.map(String) : []);
      }
      if (changes.tsl_cached_terms) {
        const next = changes.tsl_cached_terms.newValue;
        if (next && typeof next === 'object' && !Array.isArray(next)) {
          setCachedTerms(next as Record<string, TermEntry>);
        } else {
          setCachedTerms({});
        }
      }
    };

    browser.storage.onChanged.addListener(handleStorageChange);
    return () => browser.storage.onChanged.removeListener(handleStorageChange);
  }, []);

  useEffect(() => {
    return () => {
      annotatorRef.current?.stop(false);
    };
  }, []);

  const masteredKey = useMemo(() => [...masteredIds].sort().join(','), [masteredIds]);
  const initialAnnotateRef = useRef({
    annotationMatcher,
    firstOccurrenceOnly: settings.firstOccurrenceOnly,
    allowRootPre,
  });
  initialAnnotateRef.current = {
    annotationMatcher,
    firstOccurrenceOnly: settings.firstOccurrenceOnly,
    allowRootPre,
  };

  useEffect(() => {
    if (!activeOnSite) {
      annotatorRef.current?.stop(true);
      annotatorRef.current = null;
      return;
    }

    setPromptInfo((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    const {
      annotationMatcher: matcher,
      firstOccurrenceOnly,
      allowRootPre: rootPre,
    } = initialAnnotateRef.current;

    if (!annotatorRef.current) {
      const annotator = new PageAnnotator(matcher, firstOccurrenceOnly, rootPre);
      annotator.start(document.body);
      annotatorRef.current = annotator;
    } else {
      annotatorRef.current.restart(matcher, firstOccurrenceOnly, document.body, rootPre);
    }
  }, [activeOnSite, masteredKey, settings.firstOccurrenceOnly, allowRootPre]);

  // Keep dynamic MutationObserver matcher fresh without restarting full-page annotation.
  useEffect(() => {
    annotatorRef.current?.updateConfig(annotationMatcher, settings.firstOccurrenceOnly, allowRootPre);
  }, [annotationMatcher, settings.firstOccurrenceOnly, allowRootPre]);

  // High-density AI page prompt on non-whitelisted, non-blocked pages.
  useEffect(() => {
    if (
      activeOnSite ||
      isBlocked ||
      promptDismissed ||
      (!hostname && !isLocalFile) ||
      onDriveOrAcrobat
    ) {
      setPromptInfo((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    let retryTimer: number | null = null;

    const runCheck = (): boolean => {
      const sample = collectVisibleSampleText(12_000, allowRootPre);
      if (!sample) return false;
      const density = detectAiPageDensity(sample, fullMatcherRef.current);
      if (density.isHighDensityAiPage) {
        setPromptInfo({ visible: true, termCount: density.uniqueTermCount });
        return true;
      }
      return false;
    };

    const timer = window.setTimeout(() => {
      if (!runCheck()) {
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          runCheck();
        }, 1900);
      }
    }, 600);

    return () => {
      window.clearTimeout(timer);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [activeOnSite, isBlocked, promptDismissed, hostname]);

  const handleMarkMastered = useCallback(async (id: string) => {
    annotatorRef.current?.unmarkTermId(id);
    setMasteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    await sendRuntimeMessage({ type: 'MARK_MASTERED', id });
  }, []);

  const handleTermCached = useCallback((entry: TermEntry) => {
    setCachedTerms((prev) => ({ ...prev, [entry.id]: entry }));
  }, []);

  const handleEnableOnce = useCallback(() => {
    setSessionEnabled(true);
    setPromptInfo({ visible: false, termCount: 0 });
  }, []);

  const handleTrustSite = useCallback(async () => {
    setPromptInfo({ visible: false, termCount: 0 });
    await sendRuntimeMessage({ type: 'SET_SITE_RULE', hostname, mode: 'allow' });
  }, [hostname]);

  const handleNeverAsk = useCallback(async () => {
    setPromptInfo({ visible: false, termCount: 0 });
    setPromptDismissed(true);
    await sendRuntimeMessage({ type: 'SET_SITE_RULE', hostname, mode: 'block' });
  }, [hostname]);

  return (
    <>
      <ReadingOverlay
        entriesMap={entriesMap}
        fullMatcher={fullMatcher}
        hoverDelayMs={settings.hoverDelayMs}
        termSelector={`.${TERM_SPAN_CLASS}`}
        onMarkMastered={handleMarkMastered}
        onTermCached={handleTermCached}
      />

      {promptInfo.visible && (
        <div style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 2147483646 }}>
          <SitePromptToast
            termCount={promptInfo.termCount}
            hostname={hostname}
            onEnableOnce={handleEnableOnce}
            onTrustSite={handleTrustSite}
            onNeverAsk={handleNeverAsk}
            onDismiss={() => {
              setPromptInfo({ visible: false, termCount: 0 });
              setPromptDismissed(true);
            }}
          />
        </div>
      )}

      {pdfPrompt && (
        <div style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 2147483646 }}>
          <div className="flex items-center gap-2 rounded-xl border border-indigo-200 bg-white/95 px-3 py-2 text-xs text-slate-800 shadow-lg backdrop-blur-sm">
            <button
              type="button"
              onClick={() => {
                sendRuntimeMessage({
                  type: 'OPEN_PDF_VIEWER',
                  pdfUrl: pdfPrompt.mode === 'drive' ? pdfPrompt.url : undefined,
                });
              }}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
            >
              {pdfPrompt.mode === 'drive'
                ? '用 TSL-in-AI 论文阅读器打开'
                : 'Adobe 网页不支持划词 · 打开 TSL-in-AI 阅读器'}
            </button>
            <button
              type="button"
              onClick={() => {
                setDismissedPdfUrls((prev) =>
                  prev.includes(pdfPrompt.url) ? prev : [...prev, pdfPrompt.url],
                );
                setPdfPrompt(null);
              }}
              className="rounded-md px-1.5 py-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              aria-label="关闭提示"
              title="在当前页面隐藏"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const res = await sendRuntimeMessage<ExtensionStatePayload>({ type: 'GET_STATE' });
    if (!res?.ok || !res.data) return;

    const ui = await createShadowRootUi(ctx, {
      name: 'tsl-in-ai-ui',
      position: 'overlay',
      anchor: 'body',
      onMount(container) {
        const root = ReactDOM.createRoot(container);
        root.render(<ContentApp initialState={res.data!} />);
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    ui.mount();
  },
});
