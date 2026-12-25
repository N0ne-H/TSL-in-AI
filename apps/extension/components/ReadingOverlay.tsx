import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  METRIC_DIRECTION_LABELS,
  type TermEntry,
  type TermMatcher,
  type TranslateSentenceResponse,
} from '@tsl-in-ai/core';
import {
  SelectionToolbar,
  TermCard,
  TermCardSkeleton,
  TranslationPopover,
} from '@tsl-in-ai/ui';
import { browser, type Browser } from 'wxt/browser';
import {
  extractSurroundingSentence,
  extractWordOrTermAtPoint,
} from '../utils/domAnnotator';
import {
  LLM_STREAM_PORT_NAME,
  type StreamEvent,
  type StreamRequest,
} from '../utils/messaging';
import {
  computePopoverPosition,
  type AnchorRect,
  type BoxSize,
} from '../utils/positioning';

export interface ExternalInspectRequest {
  entry: TermEntry;
  anchorRect: AnchorRect;
  contextSentence?: string;
  nonce: number;
}

export interface ReadingOverlayProps {
  entriesMap: Map<string, TermEntry>;
  fullMatcher: TermMatcher;
  hoverDelayMs: number;
  termSelector: string;
  preprocessSelection?: (raw: string) => string;
  extractContextForElement?: (el: HTMLElement) => string;
  onHoverTermElement?: (el: HTMLElement | null) => void;
  onMarkMastered: (id: string) => Promise<void>;
  onTermCached: (entry: TermEntry) => void;
  externalInspectRequest?: ExternalInspectRequest | null;
}

type OverlayState =
  | { kind: 'none' }
  | {
      kind: 'toolbar';
      anchorRect: AnchorRect;
      text: string;
      localMatch?: TermEntry;
      contextSentence?: string;
    }
  | {
      kind: 'card-loading';
      anchorRect: AnchorRect;
      term: string;
      streamingPreview?: string;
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
      offlineInstant?: boolean;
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

function isInsideOverlayEvent(ev: Event): boolean {
  const path = ev.composedPath();
  return path.some(
    (el) =>
      el instanceof HTMLElement &&
      (el.tagName === 'TSL-IN-AI-UI' ||
        el.dataset.tslOverlay === 'true' ||
        el.dataset.tslDrawer === 'true'),
  );
}

/**
 * Shared interactive overlay controller for both Web Content Script and built-in PDF.js Viewer.
 * Encapsulates hover cards, Alt+hover, selection toolbar, SSE streaming port, pin lock,
 * prerequisite/related navigation history, and ResizeObserver collision-avoidance positioning.
 */
export const ReadingOverlay: React.FC<ReadingOverlayProps> = ({
  entriesMap,
  fullMatcher,
  hoverDelayMs,
  termSelector,
  preprocessSelection,
  extractContextForElement,
  onHoverTermElement,
  onMarkMastered,
  onTermCached,
  externalInspectRequest,
}) => {
  const [overlay, setOverlay] = useState<OverlayState>({ kind: 'none' });
  const [popoverSize, setPopoverSize] = useState<BoxSize>({ width: 360, height: 260 });

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const activePortRef = useRef<Browser.runtime.Port | null>(null);
  const pointerInCardRef = useRef(false);
  const hideTimerRef = useRef<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const altHoverTimerRef = useRef<number | null>(null);

  // Stable refs so DOM listeners never tear down on streaming deltas or state transitions.
  const entriesMapRef = useRef(entriesMap);
  const fullMatcherRef = useRef(fullMatcher);
  const hoverDelayRef = useRef(hoverDelayMs);
  const termSelectorRef = useRef(termSelector);
  const preprocessRef = useRef(preprocessSelection);
  const extractContextRef = useRef(extractContextForElement);
  const onHoverTermRef = useRef(onHoverTermElement);
  const overlayKindRef = useRef(overlay.kind);
  const overlayPinnedRef = useRef(overlay.kind === 'card' ? overlay.pinned : false);

  entriesMapRef.current = entriesMap;
  fullMatcherRef.current = fullMatcher;
  hoverDelayRef.current = hoverDelayMs;
  termSelectorRef.current = termSelector;
  preprocessRef.current = preprocessSelection;
  extractContextRef.current = extractContextForElement;
  onHoverTermRef.current = onHoverTermElement;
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
    onHoverTermRef.current?.(null);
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

  // Open TermCard from external triggers (e.g., clicking a term in the PDF page term list).
  useEffect(() => {
    if (!externalInspectRequest) return;
    abortActiveStream();
    setOverlay({
      kind: 'card',
      anchorRect: externalInspectRequest.anchorRect,
      entry: externalInspectRequest.entry,
      history: [],
      pinned: true,
      contextSentence: externalInspectRequest.contextSentence,
    });
  }, [externalInspectRequest, abortActiveStream]);

  useEffect(() => {
    return () => {
      abortActiveStream();
    };
  }, [abortActiveStream]);

  // ResizeObserver for collision-avoidance positioning on expand or streaming growth.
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
      const el = target.closest(termSelectorRef.current) as HTMLElement | null;
      if (!el) return;

      onHoverTermRef.current?.(el);
      if (overlayPinnedRef.current) return;

      const termId = el.dataset.termId;
      if (!termId) return;
      const entry = entriesMapRef.current.get(termId);
      if (!entry) return;

      clearHideTimer();
      clearHoverTimer();
      hoverTimerRef.current = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        const contextSentence = extractContextRef.current
          ? extractContextRef.current(el)
          : extractSurroundingSentence(el);
        setOverlay({
          kind: 'card',
          anchorRect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
          entry,
          history: [],
          pinned: false,
          contextSentence,
        });
      }, hoverDelayRef.current);
    };

    const handleMouseOut = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest(termSelectorRef.current)) {
        onHoverTermRef.current?.(null);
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
      if (isInsideOverlayEvent(ev)) return;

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
            localMatch: fullMatcherRef.current.lookupExact(hit.word),
            contextSentence: hit.contextSentence,
          });
        }
      }, hoverDelayRef.current);
    };

    const handleMouseUp = (ev: MouseEvent) => {
      if (isInsideOverlayEvent(ev)) return;
      window.setTimeout(() => {
        const sel = window.getSelection();
        const rawText = sel?.toString() ?? '';
        const text = preprocessRef.current ? preprocessRef.current(rawText) : rawText.trim();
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
        const contextSentence = anchorEl
          ? extractContextRef.current
            ? extractContextRef.current(anchorEl as HTMLElement)
            : extractSurroundingSentence(anchorEl)
          : undefined;

        abortActiveStream();
        setOverlay({
          kind: 'toolbar',
          anchorRect,
          text,
          localMatch: fullMatcherRef.current.lookupExact(text),
          contextSentence,
        });
      }, 20);
    };

    const handleMouseDown = (ev: MouseEvent) => {
      if (isInsideOverlayEvent(ev)) return;
      const kind = overlayKindRef.current;
      if (kind === 'none') return;
      if (kind === 'card' && overlayPinnedRef.current) return;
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
        onHoverTermRef.current?.(null);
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
    browser.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
  }, []);

  const handleMarkMasteredClick = useCallback(
    async (id: string) => {
      await onMarkMastered(id);
      closeOverlay();
    },
    [onMarkMastered, closeOverlay],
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
        if (event.type === 'delta') {
          setOverlay((prev) =>
            prev.kind === 'card-loading'
              ? { ...prev, streamingPreview: event.text }
              : prev,
          );
        } else if (event.type === 'done') {
          const entry = event.data as TermEntry;
          onTermCached(entry);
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
    [abortActiveStream, startStream, onTermCached],
  );

  const handleTranslateText = useCallback(
    (sentence: string, anchorRect: AnchorRect, forceAi = false) => {
      if (!forceAi) {
        const exactTerm = fullMatcherRef.current.lookupExact(sentence);
        if (exactTerm) {
          abortActiveStream();
          setOverlay({
            kind: 'translation',
            anchorRect,
            sourceText: sentence,
            loading: false,
            streaming: false,
            offlineInstant: true,
            translation: `${exactTerm.zhName}${
              exactTerm.metricDirection
                ? `（${METRIC_DIRECTION_LABELS[exactTerm.metricDirection]}）`
                : ''
            }\n${exactTerm.briefIntuition}`,
            notes: `作用：${exactTerm.roleInAI}`,
            matchedTerms: [exactTerm],
          });
          return;
        }
      }

      setOverlay({
        kind: 'translation',
        anchorRect,
        sourceText: sentence,
        loading: true,
        streaming: true,
        offlineInstant: false,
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
    [abortActiveStream, startStream],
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

  if (overlay.kind === 'none') return null;

  const placement = computePopoverPosition(overlay.anchorRect, popoverSize, {
    width: window.innerWidth,
    height: window.innerHeight,
  });

  return (
    <div
      ref={overlayRef}
      data-tsl-overlay="true"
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
          offlineEntry={overlay.localMatch}
          onExplain={() =>
            handleExplainText(overlay.text, overlay.anchorRect, overlay.contextSentence)
          }
          onTranslate={() => handleTranslateText(overlay.text, overlay.anchorRect)}
        />
      )}

      {overlay.kind === 'card-loading' && (
        <TermCardSkeleton
          term={overlay.term}
          streamingPreview={overlay.streamingPreview}
          onCancel={closeOverlay}
        />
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
          onMarkMastered={handleMarkMasteredClick}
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
          offlineInstant={overlay.offlineInstant}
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
          onForceAiTranslate={
            overlay.offlineInstant
              ? () => handleTranslateText(overlay.sourceText, overlay.anchorRect, true)
              : undefined
          }
          onOpenOptions={handleOpenOptions}
          onRetry={() => handleTranslateText(overlay.sourceText, overlay.anchorRect, true)}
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
  );
};
