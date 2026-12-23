import {
  BUILTIN_GLOSSARY,
  OpenAICompatibleProvider,
  TermMatcher,
} from '@tsl-in-ai/core';
import { browser } from 'wxt/browser';
import type { ExtensionMessage, MessageResponse } from '../utils/messaging';
import { storage } from '../utils/storage';

const ARXIV_PDF_RE = /^https?:\/\/arxiv\.org\/pdf\/([^?#]+?)(?:\.pdf)?(?:[?#].*)?$/i;

function getViewerUrl(pdfUrl?: string): string {
  const base = browser.runtime.getURL('/viewer.html');
  if (!pdfUrl) return base;
  return `${base}?file=${encodeURIComponent(pdfUrl)}`;
}

async function handleMessage(message: ExtensionMessage): Promise<MessageResponse> {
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
      const allEntries = [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)];
      const matcher = new TermMatcher(allEntries);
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
      return { ok: true, data: entry };
    }

    case 'TRANSLATE_SENTENCE': {
      const [cachedTerms, settings] = await Promise.all([
        storage.getCachedTerms(),
        storage.getSettings(),
      ]);
      const allEntries = [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)];
      const matcher = new TermMatcher(allEntries);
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
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const message = rawMessage as ExtensionMessage;
    handleMessage(message)
      .then((res) => sendResponse(res))
      .catch((err: unknown) => {
        const text = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error: text } satisfies MessageResponse);
      });
    return true;
  });

  // Optional auto-redirect for arxiv.org/pdf/* (disabled by default in settings).
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (!changeInfo.url) return;
    if (!ARXIV_PDF_RE.test(changeInfo.url)) return;
    if (changeInfo.url.startsWith(browser.runtime.getURL('/viewer.html'))) return;

    storage.getSettings().then((settings) => {
      if (!settings.autoRedirectArxivPdf) return;
      browser.tabs.update(tabId, { url: getViewerUrl(changeInfo.url) });
    });
  });
});
