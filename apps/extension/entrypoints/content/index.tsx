import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import {
  BUILTIN_GLOSSARY,
  TermMatcher,
  isAiSite,
  type TermEntry,
  type TranslateSentenceResponse,
} from '@tsl-in-ai/core';
import { SelectionToolbar, TermCard, TranslationPopover } from '@tsl-in-ai/ui';
import { browser } from 'wxt/browser';
import type { ExtensionStatePayload, MessageResponse } from '../../utils/messaging';
import './style.css';

const TERM_SPAN_CLASS = 'tsl-in-ai-term';
const STYLE_ELEMENT_ID = 'tsl-in-ai-host-underline-style';
const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'TEXTAREA',
  'INPUT',
  'SELECT',
  'BUTTON',
]);

type OverlayState =
  | { kind: 'none' }
  | { kind: 'toolbar'; x: number; y: number; text: string }
  | {
      kind: 'card';
      x: number;
      y: number;
      entry: TermEntry;
      contextSentence?: string;
      contextExplanation?: string;
      contextLoading?: boolean;
    }
  | {
      kind: 'translation';
      x: number;
      y: number;
      sourceText: string;
      loading: boolean;
      error?: string;
      result?: TranslateSentenceResponse;
    }
  | { kind: 'error'; x: number; y: number; message: string };

function injectHostUnderlineStyle(): void {
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = `
    .${TERM_SPAN_CLASS} {
      text-decoration: underline dotted rgba(79, 70, 229, 0.45);
      text-underline-offset: 3px;
      text-decoration-thickness: 1.5px;
      cursor: help;
      border-radius: 2px;
      transition: background-color 120ms ease, text-decoration-color 120ms ease;
    }
    .${TERM_SPAN_CLASS}:hover {
      background-color: rgba(79, 70, 229, 0.08);
      text-decoration-color: rgba(79, 70, 229, 0.9);
    }
  `;
  document.head.appendChild(style);
}

function clampPosition(x: number, y: number, width = 380, height = 260): { left: number; top: number } {
  const pad = 12;
  const left = Math.max(pad, Math.min(x, window.innerWidth - width - pad));
  const top = Math.max(pad, Math.min(y, window.innerHeight - height - pad));
  return { left, top };
}

function extractSurroundingSentence(el: Element): string {
  const block = el.closest('p, li, td, blockquote, h1, h2, h3, div') ?? el;
  const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text.slice(0, 600);
}

function annotatePageTerms(matcher: TermMatcher, firstOccurrenceOnly: boolean): void {
  const seenTermIds = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`.${TERM_SPAN_CLASS}`) || parent.closest('tsl-in-ai-ui')) {
        return NodeFilter.FILTER_REJECT;
      }
      if (SKIP_TAGS.has(parent.tagName) || parent.isContentEditable) {
        return NodeFilter.FILTER_REJECT;
      }
      const value = node.nodeValue;
      if (!value || value.trim().length < 2) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }

  for (const node of textNodes) {
    const content = node.nodeValue ?? '';
    const matches = matcher.findMatches(content, {
      firstOccurrenceOnly,
      seenTermIds,
    });
    if (matches.length === 0) continue;

    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const match of matches) {
      if (match.start > cursor) {
        fragment.appendChild(document.createTextNode(content.slice(cursor, match.start)));
      }
      const span = document.createElement('span');
      span.className = TERM_SPAN_CLASS;
      span.dataset.termId = match.entry.id;
      span.textContent = match.matchedText;
      fragment.appendChild(span);
      cursor = match.end;
    }
    if (cursor < content.length) {
      fragment.appendChild(document.createTextNode(content.slice(cursor)));
    }
    node.parentNode?.replaceChild(fragment, node);
  }
}

function unmarkTermId(termId: string): void {
  const spans = document.querySelectorAll(`.${TERM_SPAN_CLASS}[data-term-id="${termId}"]`);
  for (const span of spans) {
    span.replaceWith(document.createTextNode(span.textContent ?? ''));
  }
}

function sendRuntimeMessage<T>(msg: unknown): Promise<MessageResponse<T>> {
  return browser.runtime.sendMessage(msg) as Promise<MessageResponse<T>>;
}

interface OverlayAppProps {
  initialState: ExtensionStatePayload;
  activeOnSite: boolean;
}

const OverlayApp: React.FC<OverlayAppProps> = ({ initialState, activeOnSite }) => {
  const [overlay, setOverlay] = useState<OverlayState>({ kind: 'none' });
  const [entriesMap, setEntriesMap] = useState<Map<string, TermEntry>>(() => {
    const map = new Map<string, TermEntry>();
    for (const item of [...BUILTIN_GLOSSARY, ...Object.values(initialState.cachedTerms)]) {
      map.set(item.id, item);
    }
    return map;
  });

  useEffect(() => {
    const matcher = new TermMatcher(
      Array.from(entriesMap.values()),
      initialState.masteredIds,
    );

    if (activeOnSite) {
      injectHostUnderlineStyle();
      annotatePageTerms(matcher, initialState.settings.firstOccurrenceOnly);
    }

    let hoverTimer: number | undefined;
    let hideTimer: number | undefined;
    let pointerInCard = false;

    const clearHoverTimer = () => {
      if (hoverTimer !== undefined) {
        window.clearTimeout(hoverTimer);
        hoverTimer = undefined;
      }
    };

    const scheduleHide = () => {
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        if (!pointerInCard) {
          setOverlay((prev) => (prev.kind === 'card' ? { kind: 'none' } : prev));
        }
      }, 220);
    };

    const handleMouseOver = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const span = target.closest(`.${TERM_SPAN_CLASS}`) as HTMLElement | null;
      if (!span) return;
      const termId = span.dataset.termId;
      if (!termId) return;
      const entry = entriesMap.get(termId);
      if (!entry) return;

      if (hideTimer !== undefined) {
        window.clearTimeout(hideTimer);
        hideTimer = undefined;
      }
      clearHoverTimer();
      hoverTimer = window.setTimeout(() => {
        const rect = span.getBoundingClientRect();
        setOverlay({
          kind: 'card',
          x: rect.left,
          y: rect.bottom + 8,
          entry,
          contextSentence: extractSurroundingSentence(span),
        });
      }, initialState.settings.hoverDelayMs);
    };

    const handleMouseOut = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest(`.${TERM_SPAN_CLASS}`)) {
        clearHoverTimer();
        scheduleHide();
      }
    };

    const handleMouseUp = (ev: MouseEvent) => {
      // Ignore clicks inside our own Shadow DOM overlay.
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
        const rect = range?.getBoundingClientRect();
        setOverlay({
          kind: 'toolbar',
          x: rect ? rect.left : ev.clientX,
          y: rect ? rect.bottom + 8 : ev.clientY + 8,
          text,
        });
      }, 20);
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOverlay({ kind: 'none' });
      }
    };

    document.addEventListener('mouseover', handleMouseOver);
    document.addEventListener('mouseout', handleMouseOut);
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('keydown', handleKeyDown);

    const cardEnter = () => {
      pointerInCard = true;
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
    };
    const cardLeave = () => {
      pointerInCard = false;
      scheduleHide();
    };
    window.addEventListener('tsl-card-enter', cardEnter);
    window.addEventListener('tsl-card-leave', cardLeave);

    return () => {
      clearHoverTimer();
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
      document.removeEventListener('mouseover', handleMouseOver);
      document.removeEventListener('mouseout', handleMouseOut);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('tsl-card-enter', cardEnter);
      window.removeEventListener('tsl-card-leave', cardLeave);
    };
  }, [activeOnSite, entriesMap, initialState.masteredIds, initialState.settings.firstOccurrenceOnly, initialState.settings.hoverDelayMs]);

  const handleMarkMastered = async (id: string) => {
    await sendRuntimeMessage({ type: 'MARK_MASTERED', id });
    unmarkTermId(id);
    setOverlay({ kind: 'none' });
  };

  const handleExplainText = async (term: string, x: number, y: number, contextSentence?: string) => {
    const matcher = new TermMatcher(Array.from(entriesMap.values()));
    const local = matcher.lookupExact(term);
    if (local) {
      setOverlay({ kind: 'card', x, y, entry: local, contextSentence });
      return;
    }

    const res = await sendRuntimeMessage<TermEntry>({
      type: 'EXPLAIN_TERM',
      term,
      contextSentence,
    });
    if (!res.ok || !res.data) {
      setOverlay({ kind: 'error', x, y, message: res.error ?? '未能获取术语解释。' });
      return;
    }
    const entry = res.data;
    setEntriesMap((prev) => new Map(prev).set(entry.id, entry));
    setOverlay({ kind: 'card', x, y, entry, contextSentence });
  };

  const handleTranslateText = async (sentence: string, x: number, y: number) => {
    setOverlay({ kind: 'translation', x, y, sourceText: sentence, loading: true });
    const res = await sendRuntimeMessage<TranslateSentenceResponse>({
      type: 'TRANSLATE_SENTENCE',
      sentence,
    });
    if (!res.ok || !res.data) {
      setOverlay({
        kind: 'translation',
        x,
        y,
        sourceText: sentence,
        loading: false,
        error: res.error ?? '翻译失败，请检查选项页中的 API 配置。',
      });
      return;
    }
    setOverlay({
      kind: 'translation',
      x,
      y,
      sourceText: sentence,
      loading: false,
      result: res.data,
    });
  };

  const handleAskContext = async (entry: TermEntry, sentence: string) => {
    setOverlay((prev) =>
      prev.kind === 'card' ? { ...prev, contextLoading: true } : prev,
    );
    const res = await sendRuntimeMessage<string>({
      type: 'EXPLAIN_IN_CONTEXT',
      entry,
      contextSentence: sentence,
    });
    setOverlay((prev) =>
      prev.kind === 'card'
        ? {
            ...prev,
            contextLoading: false,
            contextExplanation: res.ok && res.data ? res.data : res.error ?? '上下文分析失败。',
          }
        : prev,
    );
  };

  if (overlay.kind === 'none') return null;

  const pos =
    overlay.kind === 'toolbar'
      ? clampPosition(overlay.x, overlay.y, 200, 48)
      : overlay.kind === 'translation'
        ? clampPosition(overlay.x, overlay.y, 420, 260)
        : clampPosition(overlay.x, overlay.y, 360, 280);

  return (
    <div
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 2147483647 }}
      onMouseEnter={() => window.dispatchEvent(new Event('tsl-card-enter'))}
      onMouseLeave={() => window.dispatchEvent(new Event('tsl-card-leave'))}
    >
      {overlay.kind === 'toolbar' && (
        <SelectionToolbar
          onExplain={() => handleExplainText(overlay.text, overlay.x, overlay.y)}
          onTranslate={() => handleTranslateText(overlay.text, overlay.x, overlay.y)}
        />
      )}

      {overlay.kind === 'card' && (
        <TermCard
          entry={overlay.entry}
          contextSentence={overlay.contextSentence}
          contextExplanation={overlay.contextExplanation}
          contextLoading={overlay.contextLoading}
          onMarkMastered={handleMarkMastered}
          onSelectRelated={(name) =>
            handleExplainText(name, overlay.x, overlay.y, overlay.contextSentence)
          }
          onAskContext={handleAskContext}
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}

      {overlay.kind === 'translation' && (
        <TranslationPopover
          sourceText={overlay.sourceText}
          loading={overlay.loading}
          error={overlay.error}
          translation={overlay.result?.translation}
          notes={overlay.result?.notes}
          matchedTerms={overlay.result?.matchedTerms ?? []}
          onSelectTerm={(entry) =>
            setOverlay({
              kind: 'card',
              x: overlay.x,
              y: overlay.y,
              entry,
              contextSentence: overlay.sourceText,
            })
          }
          onClose={() => setOverlay({ kind: 'none' })}
        />
      )}

      {overlay.kind === 'error' && (
        <div className="w-[300px] rounded-xl border border-rose-200 bg-white p-3 text-xs text-rose-700 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <span>{overlay.message}</span>
            <button
              type="button"
              onClick={() => setOverlay({ kind: 'none' })}
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default defineContentScript({
  matches: ['<all_urls>'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const res = await sendRuntimeMessage<ExtensionStatePayload>({ type: 'GET_STATE' });
    if (!res?.ok || !res.data) return;

    const activeOnSite = isAiSite(window.location.hostname, res.data.settings);

    const ui = await createShadowRootUi(ctx, {
      name: 'tsl-in-ai-ui',
      position: 'overlay',
      anchor: 'body',
      onMount(container) {
        const root = ReactDOM.createRoot(container);
        root.render(<OverlayApp initialState={res.data!} activeOnSite={activeOnSite} />);
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    ui.mount();
  },
});
