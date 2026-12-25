import {
  BUILTIN_GLOSSARY,
  LLMError,
  OpenAICompatibleProvider,
  TermMatcher,
  formatPartialTermPreview,
  type TermEntry,
} from '@tsl-in-ai/core';
import { browser } from 'wxt/browser';
import {
  LLM_STREAM_PORT_NAME,
  type ExtensionMessage,
  type MessageResponse,
  type StreamEvent,
  type StreamRequest,
} from '../utils/messaging';
import { storage } from '../utils/storage';
import { resolvePdfSource } from '../utils/pdfSource';
import {
  NativeBypassTracker,
  appendNativeBypassHash,
  isLocalPdfFileUrl,
  shouldTakeoverHttpPdfResponse,
  shouldTakeoverTabUrl,
} from '../utils/pdfTakeover';
import type { UserSettings } from '@tsl-in-ai/core';

const PDF_VIEWER_MENU_ID = 'tsl-open-in-pdf-viewer';
const nativeBypass = new NativeBypassTracker();
let autoTakeoverPdfCache = true;

let cachedMatcherKey: string | null = null;
let cachedMatcher: TermMatcher | null = null;

function getMatcher(cachedTerms: Record<string, TermEntry>): TermMatcher {
  const key = Object.keys(cachedTerms).sort().join('|');
  if (!cachedMatcher || cachedMatcherKey !== key) {
    cachedMatcher = new TermMatcher([...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)]);
    cachedMatcherKey = key;
  }
  return cachedMatcher;
}

function invalidateMatcherCache(): void {
  cachedMatcherKey = null;
  cachedMatcher = null;
}

function getViewerUrl(pdfUrl?: string): string {
  const base = browser.runtime.getURL('/viewer.html');
  if (!pdfUrl) return base;
  return `${base}?file=${encodeURIComponent(pdfUrl)}`;
}

async function handleSiteRule(hostname: string, mode: 'allow' | 'block'): Promise<MessageResponse> {
  const cleanHost = hostname.trim().toLowerCase();
  if (!cleanHost) return { ok: false, error: '无效站点域名。' };

  const settings = await storage.getSettings();
  let aiSiteAllowlist = settings.aiSiteAllowlist.filter((d) => d.toLowerCase() !== cleanHost);
  let siteBlocklist = settings.siteBlocklist.filter((d) => d.toLowerCase() !== cleanHost);

  if (mode === 'allow') {
    aiSiteAllowlist = [...aiSiteAllowlist, cleanHost];
  } else {
    siteBlocklist = [...siteBlocklist, cleanHost];
  }

  const updated = await storage.saveSettings({
    ...settings,
    aiSiteAllowlist,
    siteBlocklist,
  });
  return { ok: true, data: updated };
}

async function handleMessage(
  message: ExtensionMessage,
  sender?: { tab?: { id?: number } },
): Promise<MessageResponse> {
  switch (message.type) {
    case 'GET_STATE': {
      const [masteredIds, cachedTerms, settings] = await Promise.all([
        storage.getMasteredIds(),
        storage.getCachedTerms(),
        storage.getSettings(),
      ]);
      return { ok: true, data: { masteredIds, cachedTerms, settings } };
    }

    case 'MARK_MASTERED': {
      const masteredIds = await storage.addMasteredId(message.id);
      return { ok: true, data: { masteredIds } };
    }

    case 'EXPLAIN_TERM': {
      const [cachedTerms, settings] = await Promise.all([
        storage.getCachedTerms(),
        storage.getSettings(),
      ]);
      const matcher = getMatcher(cachedTerms);
      const existing = matcher.lookupExact(message.term);
      if (existing) {
        return { ok: true, data: existing };
      }

      const provider = new OpenAICompatibleProvider(settings.llm);
      const entry = await provider.explainTerm({
        term: message.term,
        contextSentence: message.contextSentence,
      });
      await storage.upsertCachedTerm(entry);
      invalidateMatcherCache();
      return { ok: true, data: entry };
    }

    case 'TRANSLATE_SENTENCE': {
      const [cachedTerms, settings] = await Promise.all([
        storage.getCachedTerms(),
        storage.getSettings(),
      ]);
      const matcher = getMatcher(cachedTerms);
      const matchedTerms = matcher.extractTermsInText(message.sentence);

      const provider = new OpenAICompatibleProvider(settings.llm);
      const result = await provider.translateSentence({
        sentence: message.sentence,
        matchedTerms,
      });
      return { ok: true, data: result };
    }

    case 'EXPLAIN_IN_CONTEXT': {
      const settings = await storage.getSettings();
      const provider = new OpenAICompatibleProvider(settings.llm);
      const explanation = await provider.explainInContext({
        entry: message.entry,
        contextSentence: message.contextSentence,
      });
      return { ok: true, data: explanation };
    }

    case 'OPEN_PDF_VIEWER': {
      await browser.tabs.create({ url: getViewerUrl(message.pdfUrl) });
      return { ok: true };
    }

    case 'OPEN_NATIVE_PDF': {
      const tabId = sender?.tab?.id;
      if (typeof tabId === 'number') {
        nativeBypass.mark(tabId, message.url);
        await browser.tabs.update(tabId, { url: message.url });
      } else {
        await browser.tabs.create({ url: appendNativeBypassHash(message.url) });
      }
      return { ok: true };
    }

    case 'OPEN_EXTENSION_SETTINGS_PAGE': {
      await browser.tabs.create({ url: `chrome://extensions/?id=${browser.runtime.id}` });
      return { ok: true };
    }

    case 'OPEN_OPTIONS': {
      await browser.runtime.openOptionsPage();
      return { ok: true };
    }

    case 'SET_SITE_RULE': {
      return handleSiteRule(message.hostname, message.mode);
    }

    case 'TEST_LLM_CONNECTION': {
      const provider = new OpenAICompatibleProvider(message.config);
      const data = await provider.testConnection();
      return { ok: true, data };
    }

    case 'LIST_LLM_MODELS': {
      const provider = new OpenAICompatibleProvider(message.config);
      const models = await provider.listModels();
      return { ok: true, data: models };
    }
  }
}

export default defineBackground(() => {
  storage
    .getSettings()
    .then((settings) => {
      autoTakeoverPdfCache = settings.autoTakeoverPdf;
    })
    .catch(() => undefined);

  browser.runtime.onInstalled.addListener(() => {
    Promise.resolve(browser.contextMenus?.removeAll?.())
      .catch(() => undefined)
      .finally(() => {
        browser.contextMenus?.create?.({
          id: PDF_VIEWER_MENU_ID,
          title: '用 TSL-in-AI 论文阅读器打开',
          contexts: ['link', 'page'],
        });
      });
  });

  browser.contextMenus?.onClicked?.addListener((info, tab) => {
    if (info.menuItemId !== PDF_VIEWER_MENU_ID) return;
    const candidate = info.linkUrl || info.pageUrl || tab?.url || '';
    const resolved = resolvePdfSource(candidate);
    const targetUrl = resolved?.canOpenDirectly ? getViewerUrl(candidate) : getViewerUrl();
    browser.tabs.create({ url: targetUrl });
  });

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.tsl_cached_terms) {
      invalidateMatcherCache();
    }
    if (changes.tsl_settings?.newValue) {
      const next = changes.tsl_settings.newValue as Partial<UserSettings>;
      autoTakeoverPdfCache = next.autoTakeoverPdf ?? true;
    }
  });

  browser.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    const message = rawMessage as ExtensionMessage;
    handleMessage(message, sender)
      .then((res) => sendResponse(res))
      .catch((err: unknown) => {
        const text = err instanceof Error ? err.message : String(err);
        const canOpenSettings = err instanceof LLMError ? err.canOpenSettings : false;
        sendResponse({ ok: false, error: text, canOpenSettings } satisfies MessageResponse);
      });
    return true;
  });

  // Streaming LLM port for low-latency token deltas and abort-on-disconnect cancellation.
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== LLM_STREAM_PORT_NAME) return;

    let disconnected = false;
    let activeController: AbortController | null = null;

    const safePost = (event: StreamEvent): void => {
      if (disconnected) return;
      try {
        port.postMessage(event);
      } catch {
        disconnected = true;
      }
    };

    port.onDisconnect.addListener(() => {
      disconnected = true;
      activeController?.abort();
      activeController = null;
    });

    port.onMessage.addListener((rawReq) => {
      const req = rawReq as StreamRequest;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      (async () => {
        try {
          if (req.kind === 'TRANSLATE_SENTENCE') {
            const [cachedTerms, settings] = await Promise.all([
              storage.getCachedTerms(),
              storage.getSettings(),
            ]);
            const matcher = getMatcher(cachedTerms);
            const matchedTerms = matcher.extractTermsInText(req.sentence);

            // Push matched local terms immediately before hitting the LLM.
            safePost({ type: 'matched_terms', matchedTerms });

            const provider = new OpenAICompatibleProvider(settings.llm);
            const result = await provider.streamTranslateSentence(
              { sentence: req.sentence, matchedTerms },
              (partial) => safePost({ type: 'delta', text: partial }),
              controller.signal,
            );
            safePost({ type: 'done', data: result });
            return;
          }

          if (req.kind === 'EXPLAIN_TERM') {
            const [cachedTerms, settings] = await Promise.all([
              storage.getCachedTerms(),
              storage.getSettings(),
            ]);
            const matcher = getMatcher(cachedTerms);
            const existing = matcher.lookupExact(req.term);
            if (existing) {
              safePost({ type: 'done', data: existing });
              return;
            }

            let lastPreview = '';
            const provider = new OpenAICompatibleProvider(settings.llm);
            const entry = await provider.streamExplainTerm(
              { term: req.term, contextSentence: req.contextSentence },
              (rawAccumulated) => {
                const preview = formatPartialTermPreview(rawAccumulated);
                if (preview && preview !== lastPreview) {
                  lastPreview = preview;
                  safePost({ type: 'delta', text: preview });
                }
              },
              controller.signal,
            );
            await storage.upsertCachedTerm(entry);
            invalidateMatcherCache();
            safePost({ type: 'done', data: entry });
            return;
          }

          if (req.kind === 'EXPLAIN_IN_CONTEXT') {
            const settings = await storage.getSettings();
            const provider = new OpenAICompatibleProvider(settings.llm);
            const explanation = await provider.streamExplainInContext(
              { entry: req.entry, contextSentence: req.contextSentence },
              (accumulated) => safePost({ type: 'delta', text: accumulated }),
              controller.signal,
            );
            safePost({ type: 'done', data: explanation });
          }
        } catch (err: unknown) {
          if (controller.signal.aborted || disconnected) {
            return;
          }
          const message = err instanceof Error ? err.message : String(err);
          const canOpenSettings = err instanceof LLMError ? err.canOpenSettings : false;
          safePost({ type: 'error', message, canOpenSettings });
        } finally {
          if (activeController === controller) {
            activeController = null;
          }
        }
      })();
    });
  });

  const maybeTakeoverTabUrl = (tabId: number | undefined, rawUrl: string | undefined) => {
    if (typeof tabId !== 'number' || tabId < 0 || !rawUrl) return;
    const viewerBase = browser.runtime.getURL('/viewer.html');
    if (rawUrl.startsWith(viewerBase)) return;
    if (!shouldTakeoverTabUrl(rawUrl)) return;
    if (nativeBypass.isBypassed(tabId, rawUrl)) return;

    storage.getSettings().then(async (settings) => {
      if (!settings.autoTakeoverPdf) return;
      if (nativeBypass.isBypassed(tabId, rawUrl)) return;
      if (isLocalPdfFileUrl(rawUrl)) {
        try {
          const allowed = await browser.extension?.isAllowedFileSchemeAccess?.();
          if (allowed === false) return;
        } catch {
          // Proceed if API is unavailable.
        }
      }
      browser.tabs.update(tabId, { url: getViewerUrl(rawUrl) });
    });
  };

  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      maybeTakeoverTabUrl(tabId, changeInfo.url);
    }
  });

  browser.tabs.onCreated?.addListener((tab) => {
    const candidate = tab.pendingUrl || tab.url;
    if (candidate) {
      maybeTakeoverTabUrl(tab.id, candidate);
    }
  });

  browser.tabs.onRemoved?.addListener((tabId) => {
    nativeBypass.clearTab(tabId);
  });

  // Non-blocking HTTP header inspection catches any inline PDF URL (even without .pdf suffix).
  browser.webRequest?.onHeadersReceived?.addListener(
    (details) => {
      if (details.tabId < 0) return undefined;
      if (!autoTakeoverPdfCache) return undefined;
      if (nativeBypass.isBypassed(details.tabId, details.url)) return undefined;
      if (!shouldTakeoverHttpPdfResponse(details)) return undefined;
      if (details.url.startsWith(browser.runtime.getURL('/viewer.html'))) return undefined;

      browser.tabs.update(details.tabId, { url: getViewerUrl(details.url) });
      return undefined;
    },
    { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
    ['responseHeaders'],
  );
});
