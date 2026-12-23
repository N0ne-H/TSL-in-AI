import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import {
  BUILTIN_GLOSSARY,
  TermMatcher,
  detectAiPageDensity,
  isAiSite,
  type TermEntry,
  type TranslateSentenceResponse,
  type UserSettings,
} from '@tsl-in-ai/core';
import {
  SelectionToolbar,
  SitePromptToast,
  TermCard,
  TermCardSkeleton,
  TranslationPopover,
} from '@tsl-in-ai/ui';
import { browser, type Browser } from 'wxt/browser';
import {
  PageAnnotator,
  TERM_SPAN_CLASS,
  collectVisibleSampleText,
  extractSurroundingSentence,
  extractWordOrTermAtPoint,
} from '../../utils/domAnnotator';
import {
  LLM_STREAM_PORT_NAME,
  type ExtensionStatePayload,
  type MessageResponse,
  type StreamEvent,
  type StreamRequest,
} from '../../utils/messaging';
import {
  computePopoverPosition,
  type AnchorRect,
  type BoxSize,
} from '../../utils/positioning';
import './style.css';

type OverlayState =
  | { kind: 'none' }
  | {
      kind: 'toolbar';
      anchorRect: AnchorRect;
      text: string;
      contextSentence?: string;
    }
  | {
      kind: 'card-loading';
      anchorRect: AnchorRect;
      term: string;
      contextSentence?: string;
    }
  | {
      kind: 'card';
      anchorRect: AnchorRect;
      entry: TermEntry;
      history: TermEntry[];
      pinned: boolean;
      contextSentence?: string;
      contextExplanation?: string;
      contextLoading?: boolean;
      contextError?: string;
    }
  | {
      kind: 'translation';
      anchorRect: AnchorRect;
      sourceText: string;
      loading: boolean;
      streaming: boolean;
      translation?: string;
      notes?: string;
      matchedTerms: TermEntry[];
      error?: string;
      canOpenOptions?: boolean;
    }
  | {
      kind: 'error';
      anchorRect: AnchorRect;
      message: string;
      canOpenOptions?: boolean;
    };

function sendRuntimeMessage<T>(msg: unknown): Promise<MessageResponse<T>> {
  return browser.runtime.sendMessage(msg) as Promise<MessageResponse<T>>;
}

function getFallbackSize(kind: OverlayState['kind']): BoxSize {
  switch (kind) {
    case 'toolbar':
      return { width: 180, height: 44 };
    case 'translation':
      return { width: 420, height: 240 };
    case 'error':
      return { width: 320, height: 100 };
    default:
      return { width: 360, height: 280 };
  }
}

function mergeEntries(cachedTerms: Record<string, TermEntry>): Map<string, TermEntry> {
  const map = new Map<string, TermEntry>();
  for (const item of [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)]) {
    map.set(item.id, item);
  }
  return map;
}

interface OverlayAppProps {
  initialState: ExtensionStatePayload;
}

const OverlayApp: React.FC<OverlayAppProps> = ({ initialState }) => {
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

  const [overlay, setOverlay] = useState<OverlayState>({ kind: 'none' });
  const [popoverSize, setPopoverSize] = useState<BoxSize>({ width: 360, height: 260 });

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const annotatorRef = useRef<PageAnnotator | null>(null);
  const activePortRef = useRef<Browser.runtime.Port | null>(null);
  const pointerInCardRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const altHoverTimerRef = useRef<number | null>(null);

  const entriesMap = useMemo(() => mergeEntries(cachedTerms), [cachedTerms]);
  const fullMatcher = useMemo(
    () => new TermMatcher(Array.from(entriesMap.values())),
    [entriesMap],
  );
  const annotationMatcher = useMemo(
    () => new TermMatcher(Array.from(entriesMap.values()), masteredIds),
    [entriesMap, masteredIds],
  );

  const isWhitelisted = useMemo(() => isAiSite(hostname, settings), [hostname, settings]);
  const isBlocked = useMemo(
    () =>
      settings.siteBlocklist.some((domain) => {
        const clean = domain.trim().toLowerCase();
        return clean && (hostname === clean || hostname.endsWith(`.${clean}`));
      }),
    [hostname, settings.siteBlocklist],
  );
  const activeOnSite = isWhitelisted || sessionEnabled;

  // Refs for stable DOM event handlers without constantly tearing down listeners.
  const entriesMapRef = useRef(entriesMap);
  const fullMatcherRef = useRef(fullMatcher);
  const settingsRef = useRef(settings);
  const overlayKindRef = useRef(overlay.kind);
  const overlayPinnedRef = useRef(overlay.kind === 'card' ? overlay.pinned : false);

  entriesMapRef.current = entriesMap;
  fullMatcherRef.current = fullMatcher;
  settingsRef.current = settings;
  overlayKindRef.current = overlay.kind;
  overlayPinnedRef.current = overlay.kind === 'card' ? overlay.pinned : false;

  const abortActiveStream = useCallback(() => {
    if (activePortRef.current) {
      try {
        activePortRef.current.disconnect();
      } catch {
        // Ignore already disconnected port.
      }
      activePortRef.current = null;
    }
  }, []);

  const closeOverlay = useCallback(() => {
    abortActiveStream();
    setOverlay({ kind: 'none' });
  }, [abortActiveStream]);

  const startStream = useCallback(
    (req: StreamRequest, onEvent: (event: StreamEvent) => void) => {
      abortActiveStream();
      const port = browser.runtime.connect({ name: LLM_STREAM_PORT_NAME });
      activePortRef.current = port;

      port.onMessage.addListener((rawEvent) => {
        if (activePortRef.current !== port) return;
        const event = rawEvent as StreamEvent;
        onEvent(event);
        if (event.type === 'done' || event.type === 'error') {
          try {
            port.disconnect();
          } catch {
            // Ignore.
          }
          if (activePortRef.current === port) {
            activePortRef.current = null;
          }
        }
      });

      port.onDisconnect.addListener(() => {
        if (activePortRef.current === port) {
          activePortRef.current = null;
        }
      });

      port.postMessage(req);
    },
    [abortActiveStream],
  );

  // Sync settings, mastered terms, and cached terms live across tabs (no reload needed).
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

  // Cleanup active port on unmount.
  useEffect(() => {
    return () => {
      abortActiveStream();
      annotatorRef.current?.stop(false);
    };
  }, [abortActiveStream]);

  // Manage PageAnnotator lifecycle when site activation, masteredIds, or firstOccurrenceOnly change.
  const masteredKey = useMemo(() => [...masteredIds].sort().join(','), [masteredIds]);
  const initialAnnotateRef = useRef({
    annotationMatcher,
    firstOccurrenceOnly: settings.firstOccurrenceOnly,
  });
  initialAnnotateRef.current = {
    annotationMatcher,
    firstOccurrenceOnly: settings.firstOccurrenceOnly,
  };

  useEffect(() => {
    if (!activeOnSite) {
      annotatorRef.current?.stop(true);
      annotatorRef.current = null;
      return;
    }

    setPromptInfo((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    const { annotationMatcher: matcher, firstOccurrenceOnly } = initialAnnotateRef.current;

    if (!annotatorRef.current) {
      const annotator = new PageAnnotator(matcher, firstOccurrenceOnly);
      annotator.start(document.body);
      annotatorRef.current = annotator;
    } else {
      annotatorRef.current.restart(matcher, firstOccurrenceOnly, document.body);
    }
  }, [activeOnSite, masteredKey, settings.firstOccurrenceOnly]);

  // Keep matcher reference updated for newly added dynamic nodes when LLM cache grows
  // WITHOUT restarting full-page annotation or wiping seenTermIds!
  useEffect(() => {
    annotatorRef.current?.updateConfig(annotationMatcher, settings.firstOccurrenceOnly);
  }, [annotationMatcher, settings.firstOccurrenceOnly]);

  // High-density AI page prompt on non-whitelisted, non-blocked pages.
  useEffect(() => {
    if (activeOnSite || isBlocked || promptDismissed || !hostname) {
      setPromptInfo((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const timer = window.setTimeout(() => {
      const sample = collectVisibleSampleText(12_000);
      if (!sample) return;
      const density = detectAiPageDensity(sample, fullMatcherRef.current);
      if (density.isHighDensityAiPage) {
        setPromptInfo({ visible: true, termCount: density.uniqueTermCount });
      }
    }, 600);

    return () => window.clearTimeout(timer);
  }, [activeOnSite, isBlocked, promptDismissed, hostname]);

  // ResizeObserver for collision-avoidance positioning when card expands or streams text.
  useLayoutEffect(() => {
    if (overlay.kind === 'none') return;
    const el = overlayRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPopoverSize((prev) =>
          Math.abs(prev.width - rect.width) > 1 || Math.abs(prev.height - rect.height) > 1
            ? { width: rect.width, height: rect.height }
            : prev,
        );
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overlay.kind]);

  // Reset fallback size whenever switching overlay kinds so initial flip calculation is crisp.
  useEffect(() => {
    if (overlay.kind !== 'none') {
      setPopoverSize(getFallbackSize(overlay.kind));
    }
  }, [overlay.kind]);

  // Global hover, Alt+hover, selection toolbar, click-outside, and Escape handlers.
  useEffect(() => {
    const clearHoverTimer = () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
    };

    const clearAltTimer = () => {
      if (altHoverTimerRef.current !== null) {
        window.clearTimeout(altHoverTimerRef.current);
        altHoverTimerRef.current = null;
      }
    };

    const clearHideTimer = () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const scheduleHide = () => {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        if (!pointerInCardRef.current && !overlayPinnedRef.current) {
          setOverlay((prev) => (prev.kind === 'card' && !prev.pinned ? { kind: 'none' } : prev));
        }
      }, 240);
    };

    const handleMouseOver = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const span = target.closest(`.${TERM_SPAN_CLASS}`) as HTMLElement | null;
      if (!span) return;
      if (overlayPinnedRef.current) return;

      const termId = span.dataset.termId;
      if (!termId) return;
      const entry = entriesMapRef.current.get(termId);
      if (!entry) return;

      clearHideTimer();
      clearHoverTimer();
      hoverTimerRef.current = window.setTimeout(() => {
        const r = span.getBoundingClientRect();
        setOverlay({
          kind: 'card',
          anchorRect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
          entry,
          history: [],
          pinned: false,
          contextSentence: extractSurroundingSentence(span),
        });
      }, settingsRef.current.hoverDelayMs);
    };

    const handleMouseOut = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest(`.${TERM_SPAN_CLASS}`)) {
        clearHoverTimer();
        scheduleHide();
      }
    };

    const handleMouseMove = (ev: MouseEvent) => {
      if (!ev.altKey) {
        clearAltTimer();
        return;
      }
      if (overlayPinnedRef.current) return;
      const path = ev.composedPath();
      if (path.some((el) => el instanceof HTMLElement && el.tagName === 'TSL-IN-AI-UI')) {
        return;
      }

      const { clientX, clientY } = ev;
      clearAltTimer();
      altHoverTimerRef.current = window.setTimeout(() => {
        const hit = extractWordOrTermAtPoint(clientX, clientY, fullMatcherRef.current);
        if (!hit) return;
        clearHideTimer();
        if (hit.kind === 'known') {
          setOverlay({
            kind: 'card',
            anchorRect: hit.rect,
            entry: hit.entry,
            history: [],
            pinned: false,
            contextSentence: hit.contextSentence,
          });
        } else {
          setOverlay({
            kind: 'toolbar',
            anchorRect: hit.rect,
            text: hit.word,
            contextSentence: hit.contextSentence,
          });
        }
      }, settingsRef.current.hoverDelayMs);
    };

    const handleMouseUp = (ev: MouseEvent) => {
      const path = ev.composedPath();
      if (path.some((el) => el instanceof HTMLElement && el.tagName === 'TSL-IN-AI-UI')) {
        return;
      }
      window.setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() ?? '';
        if (!text || text.length < 2) {
          return;
        }
        const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
        const r = range?.getBoundingClientRect();
        const anchorRect: AnchorRect = r
          ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
          : { left: ev.clientX, top: ev.clientY, right: ev.clientX, bottom: ev.clientY };
        const anchorEl =
          range?.commonAncestorContainer instanceof Element
            ? range.commonAncestorContainer
            : range?.commonAncestorContainer.parentElement ?? null;
        abortActiveStream();
        setOverlay({
          kind: 'toolbar',
          anchorRect,
          text,
          contextSentence: anchorEl ? extractSurroundingSentence(anchorEl) : undefined,
        });
      }, 20);
    };

    const handleMouseDown = (ev: MouseEvent) => {
      const path = ev.composedPath();
      if (path.some((el) => el instanceof HTMLElement && el.tagName === 'TSL-IN-AI-UI')) {
        return;
      }
      const kind = overlayKindRef.current;
      if (kind === 'none') return;
      if (kind === 'card' && overlayPinnedRef.current) return;
      // Only dismiss on click outside; clicking on a term span will re-trigger hover.
      if (kind !== 'card' || !pointerInCardRef.current) {
        abortActiveStream();
        setOverlay({ kind: 'none' });
      }
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        clearHoverTimer();
        clearAltTimer();
        abortActiveStream();
        setOverlay({ kind: 'none' });
      }
    };

    document.addEventListener('mouseover', handleMouseOver);
    document.addEventListener('mouseout', handleMouseOut);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      clearHoverTimer();
      clearAltTimer();
      clearHideTimer();
      document.removeEventListener('mouseover', handleMouseOver);
      document.removeEventListener('mouseout', handleMouseOut);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [abortActiveStream]);

  const handleOpenOptions = useCallback(() => {
    sendRuntimeMessage({ type: 'OPEN_OPTIONS' });
  }, []);

  const handleMarkMastered = useCallback(
    async (id: string) => {
      annotatorRef.current?.unmarkTermId(id);
      setMasteredIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      await sendRuntimeMessage({ type: 'MARK_MASTERED', id });
      closeOverlay();
    },
    [closeOverlay],
  );

  const handleExplainText = useCallback(
    (
      term: string,
      anchorRect: AnchorRect,
      contextSentence?: string,
      history: TermEntry[] = [],
      pinned = false,
    ) => {
      const local = fullMatcherRef.current.lookupExact(term);
      if (local) {
        abortActiveStream();
        setOverlay({
          kind: 'card',
          anchorRect,
          entry: local,
          history,
          pinned,
          contextSentence,
        });
        return;
      }

      setOverlay({
        kind: 'card-loading',
        anchorRect,
        term,
        contextSentence,
      });

      startStream({ kind: 'EXPLAIN_TERM', term, contextSentence }, (event) => {
        if (event.type === 'done') {
          const entry = event.data as TermEntry;
          setCachedTerms((prev) => ({ ...prev, [entry.id]: entry }));
          setOverlay({
            kind: 'card',
            anchorRect,
            entry,
            history,
            pinned,
            contextSentence,
          });
        } else if (event.type === 'error') {
          setOverlay({
            kind: 'error',
            anchorRect,
            message: event.message,
            canOpenOptions: event.canOpenSettings,
          });
        }
      });
    },
    [abortActiveStream, startStream],
  );

  const handleTranslateText = useCallback(
    (sentence: string, anchorRect: AnchorRect) => {
      setOverlay({
        kind: 'translation',
        anchorRect,
        sourceText: sentence,
        loading: true,
        streaming: true,
        matchedTerms: [],
      });

      startStream({ kind: 'TRANSLATE_SENTENCE', sentence }, (event) => {
        if (event.type === 'matched_terms') {
          setOverlay((prev) =>
            prev.kind === 'translation'
              ? { ...prev, matchedTerms: event.matchedTerms }
              : prev,
          );
        } else if (event.type === 'delta') {
          setOverlay((prev) =>
            prev.kind === 'translation'
              ? { ...prev, loading: false, streaming: true, translation: event.text }
              : prev,
          );
        } else if (event.type === 'done') {
          const res = event.data as TranslateSentenceResponse;
          setOverlay((prev) =>
            prev.kind === 'translation'
              ? {
                  ...prev,
                  loading: false,
                  streaming: false,
                  translation: res.translation,
                  notes: res.notes,
                  matchedTerms: res.matchedTerms,
                }
              : prev,
          );
        } else if (event.type === 'error') {
          setOverlay((prev) =>
            prev.kind === 'translation'
              ? {
                  ...prev,
                  loading: false,
                  streaming: false,
                  error: event.message,
                  canOpenOptions: event.canOpenSettings,
                }
              : prev,
          );
        }
      });
    },
    [startStream],
  );

  const handleAskContext = useCallback(
    (entry: TermEntry, sentence: string) => {
      setOverlay((prev) =>
        prev.kind === 'card'
          ? {
              ...prev,
              pinned: true,
              contextLoading: true,
              contextExplanation: '',
              contextError: undefined,
            }
          : prev,
      );

      startStream(
        { kind: 'EXPLAIN_IN_CONTEXT', entry, contextSentence: sentence },
        (event) => {
          if (event.type === 'delta') {
            setOverlay((prev) =>
              prev.kind === 'card'
                ? { ...prev, contextExplanation: event.text, contextLoading: true }
                : prev,
            );
          } else if (event.type === 'done') {
            setOverlay((prev) =>
              prev.kind === 'card'
                ? {
                    ...prev,
                    contextExplanation: event.data as string,
                    contextLoading: false,
                  }
                : prev,
            );
          } else if (event.type === 'error') {
            setOverlay((prev) =>
              prev.kind === 'card'
                ? { ...prev, contextLoading: false, contextError: event.message }
                : prev,
            );
          }
        },
      );
    },
    [startStream],
  );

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

  const placement =
    overlay.kind !== 'none'
      ? computePopoverPosition(overlay.anchorRect, popoverSize, {
          width: window.innerWidth,
          height: window.innerHeight,
        })
      : null;

  return (
    <>
      {overlay.kind !== 'none' && placement && (
        <div
          ref={overlayRef}
          style={{
            position: 'fixed',
            left: placement.left,
            top: placement.top,
            zIndex: 2147483647,
          }}
          onMouseEnter={() => {
            pointerInCardRef.current = true;
            if (hideTimerRef.current !== null) {
              window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            pointerInCardRef.current = false;
            if (!overlayPinnedRef.current && overlayKindRef.current === 'card') {
              if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
              hideTimerRef.current = window.setTimeout(() => {
                if (!pointerInCardRef.current && !overlayPinnedRef.current) {
                  setOverlay((prev) =>
                    prev.kind === 'card' && !prev.pinned ? { kind: 'none' } : prev,
                  );
                }
              }, 240);
            }
          }}
        >
          {overlay.kind === 'toolbar' && (
            <SelectionToolbar
              onExplain={() =>
                handleExplainText(overlay.text, overlay.anchorRect, overlay.contextSentence)
              }
              onTranslate={() => handleTranslateText(overlay.text, overlay.anchorRect)}
            />
          )}

          {overlay.kind === 'card-loading' && (
            <TermCardSkeleton term={overlay.term} onCancel={closeOverlay} />
          )}

          {overlay.kind === 'card' && (
            <TermCard
              entry={overlay.entry}
              contextSentence={overlay.contextSentence}
              contextExplanation={overlay.contextExplanation}
              contextLoading={overlay.contextLoading}
              contextError={overlay.contextError}
              pinned={overlay.pinned}
              canGoBack={overlay.history.length > 0}
              onTogglePin={() =>
                setOverlay((prev) =>
                  prev.kind === 'card' ? { ...prev, pinned: !prev.pinned } : prev,
                )
              }
              onGoBack={() =>
                setOverlay((prev) => {
                  if (prev.kind !== 'card' || prev.history.length === 0) return prev;
                  const prevEntry = prev.history[prev.history.length - 1]!;
                  return {
                    ...prev,
                    entry: prevEntry,
                    history: prev.history.slice(0, -1),
                    contextExplanation: undefined,
                    contextError: undefined,
                    contextLoading: false,
                  };
                })
              }
              onMarkMastered={handleMarkMastered}
              onSelectRelated={(name) =>
                handleExplainText(
                  name,
                  overlay.anchorRect,
                  overlay.contextSentence,
                  [...overlay.history, overlay.entry],
                  true,
                )
              }
              onAskContext={handleAskContext}
              onOpenOptions={handleOpenOptions}
              onClose={closeOverlay}
            />
          )}

          {overlay.kind === 'translation' && (
            <TranslationPopover
              sourceText={overlay.sourceText}
              loading={overlay.loading}
              streaming={overlay.streaming}
              error={overlay.error}
              canOpenOptions={overlay.canOpenOptions}
              translation={overlay.translation}
              notes={overlay.notes}
              matchedTerms={overlay.matchedTerms}
              onSelectTerm={(entry) =>
                setOverlay({
                  kind: 'card',
                  anchorRect: overlay.anchorRect,
                  entry,
                  history: [],
                  pinned: true,
                  contextSentence: overlay.sourceText,
                })
              }
              onOpenOptions={handleOpenOptions}
              onRetry={() => handleTranslateText(overlay.sourceText, overlay.anchorRect)}
              onClose={closeOverlay}
            />
          )}

          {overlay.kind === 'error' && (
            <div className="w-[320px] max-w-[92vw] rounded-xl border border-rose-200 bg-white p-3.5 text-xs text-rose-700 shadow-xl space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="leading-relaxed">{overlay.message}</span>
                <button
                  type="button"
                  onClick={closeOverlay}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="关闭"
                >
                  ×
                </button>
              </div>
              {overlay.canOpenOptions && (
                <button
                  type="button"
                  onClick={handleOpenOptions}
                  className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-700 cursor-pointer"
                >
                  前往设置
                </button>
              )}
            </div>
          )}
        </div>
      )}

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
        root.render(<OverlayApp initialState={res.data!} />);
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    ui.mount();
  },
});
