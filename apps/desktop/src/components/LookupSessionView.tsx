import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LLMError,
  OpenAICompatibleProvider,
  formatPartialTermPreview,
  type FuzzyTermMatch,
  type TermEntry,
  type TermMatcher,
} from '@tsl-in-ai/core';
import { TermCard, TermCardSkeleton, TranslationPopover } from '@tsl-in-ai/ui';
import { Check, Copy, Languages, Pencil, Sparkles } from 'lucide-react';
import { createDesktopFetch } from '../utils/desktopFetch';
import { classifyDesktopQuery, cleanDesktopSelectedText } from '../utils/lookupClassifier';
import { desktopStorage } from '../utils/storage';
import type { DesktopSettings, LookupSource } from '../utils/types';

export interface LookupSessionViewProps {
  query: string;
  source: LookupSource;
  nonce: number;
  settings: DesktopSettings;
  entriesMap: Map<string, TermEntry>;
  matcher: TermMatcher;
  pinned?: boolean;
  onTogglePin?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
  onTermCached?: (entry: TermEntry) => void;
  onMastered?: (id: string) => void;
  onHistoryAdded?: () => void;
  showModeBar?: boolean;
  showQueryEditor?: boolean;
}

type ViewState =
  | { kind: 'idle' }
  | {
      kind: 'term-loading';
      term: string;
      streamingPreview?: string;
    }
  | {
      kind: 'term';
      entry: TermEntry;
      history: TermEntry[];
      contextExplanation?: string;
      contextLoading?: boolean;
      contextError?: string;
    }
  | {
      kind: 'translate';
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
      message: string;
      canOpenOptions?: boolean;
    };

export const LookupSessionView: React.FC<LookupSessionViewProps> = ({
  query,
  source,
  nonce,
  settings,
  entriesMap,
  matcher,
  pinned = false,
  onTogglePin,
  onOpenSettings,
  onClose,
  onTermCached,
  onMastered,
  onHistoryAdded,
  showModeBar = true,
  showQueryEditor = true,
}) => {
  const [activeQuery, setActiveQuery] = useState(() => cleanDesktopSelectedText(query));
  const [editingQuery, setEditingQuery] = useState(false);
  const [draftQuery, setDraftQuery] = useState(() => cleanDesktopSelectedText(query));
  const [mode, setMode] = useState<'term' | 'translate'>('term');
  const [state, setState] = useState<ViewState>({ kind: 'idle' });
  const [ocrRecoveredNote, setOcrRecoveredNote] = useState<{
    original: string;
    matchedTerm: string;
  } | null>(null);
  const [suggestions, setSuggestions] = useState<FuzzyTermMatch[]>([]);
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const fetchImpl = useMemo(() => createDesktopFetch(), []);

  const cancelInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => () => cancelInFlight(), [cancelInFlight]);

  useEffect(() => {
    if (editingQuery && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingQuery]);

  const runTermLookup = useCallback(
    async (
      targetTerm: string,
      pushHistoryFrom?: TermEntry[],
      bypassRecovery = false,
      allowOcrAutoRecover?: boolean,
    ) => {
      cancelInFlight();
      const cleaned = cleanDesktopSelectedText(targetTerm);
      if (!cleaned) return;

      const isTracingRelated = Boolean(pushHistoryFrom && pushHistoryFrom.length > 0);
      const shouldRecoverOcr =
        !bypassRecovery && !isTracingRelated && (allowOcrAutoRecover ?? source === 'ocr');

      if (!bypassRecovery) {
        const exact = matcher.lookupExact(cleaned);
        if (exact) {
          setOcrRecoveredNote(null);
          setSuggestions([]);
          setState({
            kind: 'term',
            entry: exact,
            history: pushHistoryFrom ?? [],
          });
          void desktopStorage
            .addHistory({
              query: cleaned,
              mode: 'term',
              summary: `${exact.zhName} · ${exact.briefIntuition}`.slice(0, 80),
              source,
            })
            .then(() => onHistoryAdded?.());
          return;
        }

        const recovery = matcher.lookupWithOcrRecovery(cleaned);
        if (
          recovery?.recovered &&
          (recovery.reason === 'compact' || shouldRecoverOcr)
        ) {
          setOcrRecoveredNote({
            original: cleaned,
            matchedTerm: recovery.entry.term,
          });
          setSuggestions([]);
          setState({
            kind: 'term',
            entry: recovery.entry,
            history: pushHistoryFrom ?? [],
          });
          void desktopStorage
            .addHistory({
              query: recovery.entry.term,
              mode: 'term',
              summary: `${recovery.entry.zhName} · ${recovery.entry.briefIntuition}`.slice(0, 80),
              source,
            })
            .then(() => onHistoryAdded?.());
          return;
        }

        setOcrRecoveredNote(null);
        setSuggestions(isTracingRelated ? [] : matcher.suggestCloseTerms(cleaned, 3));
      } else {
        setOcrRecoveredNote(null);
        setSuggestions([]);
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setState({ kind: 'term-loading', term: cleaned });

      try {
        const provider = new OpenAICompatibleProvider(settings.llm, fetchImpl);
        const entry = await provider.streamExplainTerm(
          { term: cleaned },
          (raw) => {
            if (controller.signal.aborted) return;
            const preview = formatPartialTermPreview(raw) ?? undefined;
            setState({
              kind: 'term-loading',
              term: cleaned,
              streamingPreview: preview,
            });
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;
        await desktopStorage.putCachedTerm(entry);
        onTermCached?.(entry);
        setState({
          kind: 'term',
          entry,
          history: pushHistoryFrom ?? [],
        });
        void desktopStorage
          .addHistory({
            query: cleaned,
            mode: 'term',
            summary: `${entry.zhName} · ${entry.briefIntuition}`.slice(0, 80),
            source,
          })
          .then(() => onHistoryAdded?.());
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof LLMError) {
          setState({
            kind: 'error',
            message: err.message,
            canOpenOptions: err.canOpenSettings,
          });
        } else {
          setState({
            kind: 'error',
            message: err instanceof Error ? err.message : '解析失败，请检查模型配置后重试。',
            canOpenOptions: true,
          });
        }
      }
    },
    [cancelInFlight, fetchImpl, matcher, onHistoryAdded, onTermCached, settings.llm, source],
  );

  const runTranslation = useCallback(
    async (text: string) => {
      cancelInFlight();
      const cleaned = text.trim();
      if (!cleaned) return;

      const matches = matcher.findMatches(cleaned, { firstOccurrenceOnly: true });
      const uniqueTerms = Array.from(new Map(matches.map((m) => [m.entry.id, m.entry])).values());

      const controller = new AbortController();
      abortRef.current = controller;
      setState({
        kind: 'translate',
        sourceText: cleaned,
        loading: true,
        streaming: true,
        matchedTerms: uniqueTerms,
      });

      try {
        const provider = new OpenAICompatibleProvider(settings.llm, fetchImpl);
        const res = await provider.streamTranslateSentence(
          { sentence: cleaned, matchedTerms: uniqueTerms },
          (partial) => {
            if (controller.signal.aborted) return;
            setState((prev) =>
              prev.kind === 'translate'
                ? { ...prev, loading: false, streaming: true, translation: partial }
                : prev,
            );
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;
        setState({
          kind: 'translate',
          sourceText: cleaned,
          loading: false,
          streaming: false,
          translation: res.translation,
          notes: res.notes,
          matchedTerms: uniqueTerms,
        });
        void desktopStorage
          .addHistory({
            query: cleaned,
            mode: 'translate',
            summary: res.translation.slice(0, 80),
            source,
          })
          .then(() => onHistoryAdded?.());
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof LLMError) {
          setState({
            kind: 'translate',
            sourceText: cleaned,
            loading: false,
            streaming: false,
            matchedTerms: uniqueTerms,
            error: err.message,
            canOpenOptions: err.canOpenSettings,
          });
        } else {
          setState({
            kind: 'translate',
            sourceText: cleaned,
            loading: false,
            streaming: false,
            matchedTerms: uniqueTerms,
            error: err instanceof Error ? err.message : '翻译失败，请检查模型配置后重试。',
            canOpenOptions: true,
          });
        }
      }
    },
    [cancelInFlight, fetchImpl, matcher, onHistoryAdded, settings.llm, source],
  );

  // Trigger fresh lookup when nonce or incoming query changes.
  useEffect(() => {
    const incoming = cleanDesktopSelectedText(query);
    setActiveQuery(incoming);
    setDraftQuery(incoming);
    setEditingQuery(false);
    setOcrRecoveredNote(null);
    setSuggestions([]);

    if (!incoming) {
      cancelInFlight();
      setState({ kind: 'idle' });
      return;
    }

    const nextClassified = classifyDesktopQuery(incoming, matcher, source);
    setMode(nextClassified.defaultMode);
    if (nextClassified.defaultMode === 'term') {
      void runTermLookup(nextClassified.cleaned, undefined, false, source === 'ocr');
    } else {
      void runTranslation(nextClassified.cleaned);
    }
    // Intentionally depend on nonce & query so re-running same query with new nonce works cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, query]);

  const submitEditedQuery = (rawNext: string) => {
    const cleaned = cleanDesktopSelectedText(rawNext);
    if (!cleaned) return;
    setActiveQuery(cleaned);
    setDraftQuery(cleaned);
    setEditingQuery(false);
    const nextClassified = classifyDesktopQuery(cleaned, matcher, source);
    setMode(nextClassified.defaultMode);
    if (nextClassified.defaultMode === 'term') {
      void runTermLookup(cleaned, undefined, false, source === 'ocr');
    } else {
      setOcrRecoveredNote(null);
      setSuggestions(nextClassified.suggestions);
      void runTranslation(cleaned);
    }
  };

  const handleOpenEditor = () => {
    setDraftQuery(activeQuery);
    setEditingQuery(true);
  };

  const handleSwitchMode = (nextMode: 'term' | 'translate') => {
    if (!activeQuery) return;
    setMode(nextMode);
    if (nextMode === 'term') {
      void runTermLookup(activeQuery, undefined, false, source === 'ocr');
    } else {
      setOcrRecoveredNote(null);
      void runTranslation(activeQuery);
    }
  };

  const handleSelectRelated = (termName: string) => {
    setOcrRecoveredNote(null);
    setSuggestions([]);
    if (state.kind === 'term') {
      void runTermLookup(termName, [...state.history, state.entry], false, false);
    } else {
      void runTermLookup(termName, undefined, false, false);
    }
  };

  const handleSelectSuggestion = (item: FuzzyTermMatch) => {
    cancelInFlight();
    setOcrRecoveredNote(null);
    setSuggestions([]);
    setEditingQuery(false);
    setActiveQuery(item.entry.term);
    setDraftQuery(item.entry.term);
    setMode('term');
    setState({
      kind: 'term',
      entry: item.entry,
      history: [],
    });
    void desktopStorage
      .addHistory({
        query: item.entry.term,
        mode: 'term',
        summary: `${item.entry.zhName} · ${item.entry.briefIntuition}`.slice(0, 80),
        source,
      })
      .then(() => onHistoryAdded?.());
  };

  const handleSelectMatchedTerm = (entry: TermEntry) => {
    cancelInFlight();
    setOcrRecoveredNote(null);
    setSuggestions([]);
    setMode('term');
    setState({
      kind: 'term',
      entry,
      history: [],
    });
  };

  const handleGoBack = () => {
    if (state.kind !== 'term' || state.history.length === 0) return;
    const prevEntry = state.history[state.history.length - 1]!;
    setState({
      kind: 'term',
      entry: prevEntry,
      history: state.history.slice(0, -1),
    });
  };

  const handleMarkMastered = async (id: string) => {
    await desktopStorage.markMastered(id);
    onMastered?.(id);
  };

  const copyableText = useMemo(() => {
    if (state.kind === 'term') {
      return `${state.entry.term} (${state.entry.zhName})\n${state.entry.briefIntuition}\n${state.entry.roleInAI}`;
    }
    if (state.kind === 'translate' && state.translation) {
      return state.translation;
    }
    return activeQuery;
  }, [activeQuery, state]);

  const handleCopy = async () => {
    if (!copyableText) return;
    try {
      await navigator.clipboard.writeText(copyableText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard write errors
    }
  };

  if (!activeQuery || state.kind === 'idle') {
    return null;
  }

  const showSuggestions =
    suggestions.length > 0 &&
    (state.kind === 'term-loading' ||
      state.kind === 'error' ||
      (state.kind === 'term' && state.entry.source === 'llm-cache'));

  return (
    <div
      className={`space-y-2 ${
        state.kind === 'translate'
          ? 'w-[420px] max-w-[min(420px,calc(100vw-16px))]'
          : 'w-[388px] max-w-[min(388px,calc(100vw-16px))]'
      }`}
    >
      {showQueryEditor && (
        <div className="rounded-xl border border-slate-900/[0.08] bg-white/86 px-2.5 py-1.5 shadow-[0_4px_14px_-8px_rgba(15,23,42,0.12)] backdrop-blur-md">
          {editingQuery ? (
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                submitEditedQuery(draftQuery);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                ref={editInputRef}
                data-tsl-inline-editor="true"
                type="text"
                value={draftQuery}
                onChange={(ev) => setDraftQuery(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Escape') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    setDraftQuery(activeQuery);
                    setEditingQuery(false);
                  }
                }}
                placeholder="修正词条或粘贴英文短句后回车"
                className="min-w-0 flex-1 rounded-lg border border-[#2f5bea]/45 bg-white px-2.5 py-1 text-[13px] text-slate-900 outline-none focus:border-[#2f5bea]"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-[#2f5bea] px-2.5 py-1 text-[13px] font-medium text-white transition-[background-color] duration-[160ms] hover:bg-[#2348c7] cursor-pointer"
              >
                重查
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftQuery(activeQuery);
                  setEditingQuery(false);
                }}
                className="shrink-0 rounded-lg px-2 py-1 text-[13px] font-medium text-[#526071] transition-colors duration-[160ms] hover:bg-slate-900/[0.05] hover:text-slate-950 cursor-pointer"
              >
                取消
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleOpenEditor}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer group"
                title="点击修改词条或纠正 OCR 误认后重查"
              >
                {source === 'ocr' && (
                  <span className="shrink-0 text-[12px] font-semibold tracking-wide text-[#2f5bea]">
                    OCR
                  </span>
                )}
                <span className="truncate text-[13px] font-medium text-slate-800 group-hover:text-slate-950">
                  {activeQuery}
                </span>
              </button>
              <button
                type="button"
                onClick={handleOpenEditor}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-[13px] font-medium text-[#526071] transition-[background-color,color] duration-[160ms] hover:bg-slate-900/[0.05] hover:text-[#2f5bea] cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                改词
              </button>
            </div>
          )}
        </div>
      )}

      {showModeBar && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div
            role="tablist"
            aria-label="查询模式"
            className="inline-flex rounded-xl border border-slate-900/[0.08] bg-white/80 p-0.5 backdrop-blur-sm"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'term'}
              onClick={() => handleSwitchMode('term')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none cursor-pointer ${
                mode === 'term'
                  ? 'bg-[#2f5bea] text-white shadow-sm'
                  : 'text-[#526071] hover:text-slate-950'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              查作术语
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'translate'}
              onClick={() => handleSwitchMode('translate')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none cursor-pointer ${
                mode === 'translate'
                  ? 'bg-[#2f5bea] text-white shadow-sm'
                  : 'text-[#526071] hover:text-slate-950'
              }`}
            >
              <Languages className="h-3.5 w-3.5" />
              整句精译
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium text-[#526071] transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.05] hover:text-slate-950 cursor-pointer"
            title="复制当前结果"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      )}

      {ocrRecoveredNote && state.kind === 'term' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-r-xl border-l-2 border-[#2f5bea] bg-white/88 px-3 py-2 text-[13px] text-slate-700 shadow-[0_4px_12px_-8px_rgba(15,23,42,0.12)] backdrop-blur-sm">
          <span className="min-w-0 break-words">
            已将「<strong className="font-semibold text-slate-900">{ocrRecoveredNote.original}</strong>」纠偏为{' '}
            <strong className="font-semibold text-[#2f5bea]">{ocrRecoveredNote.matchedTerm}</strong>
          </span>
          <div className="flex shrink-0 items-center gap-2.5">
            {showQueryEditor && (
              <button
                type="button"
                onClick={handleOpenEditor}
                className="font-medium text-[#526071] underline underline-offset-2 transition-colors duration-[160ms] hover:text-slate-950 cursor-pointer"
              >
                改词
              </button>
            )}
            <button
              type="button"
              onClick={() => void runTermLookup(ocrRecoveredNote.original, undefined, true, false)}
              className="font-medium text-[#2f5bea] underline underline-offset-2 transition-colors duration-[160ms] hover:text-[#2348c7] cursor-pointer"
            >
              按原文问 AI
            </button>
          </div>
        </div>
      )}

      {showSuggestions && (
        <div className="rounded-xl border border-slate-900/[0.08] bg-white/86 px-3 py-2 backdrop-blur-sm">
          <p className="text-[12px] font-medium text-[#526071]">离线词库近似词（点击秒开）：</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {suggestions.map((item) => (
              <button
                key={item.entry.id}
                type="button"
                onClick={() => handleSelectSuggestion(item)}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#2f5bea]/25 bg-[#2f5bea]/[0.06] px-2.5 py-0.5 text-[12px] font-medium text-[#2f5bea] transition-[background-color,border-color] duration-[160ms] hover:border-[#2f5bea]/45 hover:bg-[#2f5bea]/[0.12] cursor-pointer"
              >
                <span className="truncate">{item.entry.term}</span>
                <span className="text-[#526071]">· {item.entry.zhName}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {state.kind === 'term-loading' && (
        <TermCardSkeleton
          term={state.term}
          streamingPreview={state.streamingPreview}
          onCancel={() => {
            cancelInFlight();
            setState({
              kind: 'error',
              message: '已取消解析。',
              canOpenOptions: false,
            });
          }}
        />
      )}

      {state.kind === 'term' && (
        <TermCard
          entry={entriesMap.get(state.entry.id) ?? state.entry}
          pinned={pinned}
          canGoBack={state.history.length > 0}
          onTogglePin={onTogglePin}
          onGoBack={handleGoBack}
          onMarkMastered={handleMarkMastered}
          onSelectRelated={handleSelectRelated}
          onOpenOptions={onOpenSettings}
          onClose={onClose}
        />
      )}

      {state.kind === 'translate' && (
        <TranslationPopover
          sourceText={state.sourceText}
          translation={state.translation}
          notes={state.notes}
          matchedTerms={state.matchedTerms}
          loading={state.loading}
          streaming={state.streaming}
          error={state.error}
          canOpenOptions={state.canOpenOptions}
          onSelectTerm={handleSelectMatchedTerm}
          onOpenOptions={onOpenSettings}
          onRetry={() => void runTranslation(state.sourceText)}
          onClose={onClose}
        />
      )}

      {state.kind === 'error' && (
        <div className="w-[388px] max-w-[min(388px,calc(100vw-16px))] rounded-2xl border border-slate-900/[0.09] bg-[#fbfcfe]/96 p-5 text-left shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14)] backdrop-blur-md">
          <p className="text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
            无法完成解析
          </p>
          <p className="mt-2 border-l-2 border-rose-400 pl-3 text-[14px] leading-[1.6] text-rose-700 break-words">
            {state.message}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-[13px]">
            {state.canOpenOptions && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded-lg bg-[#2f5bea] px-3 py-1.5 font-medium text-white transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] cursor-pointer"
              >
                前往设置检查模型
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                mode === 'term'
                  ? void runTermLookup(activeQuery, undefined, false, source === 'ocr')
                  : void runTranslation(activeQuery)
              }
              className="font-medium text-slate-700 underline underline-offset-2 transition-colors duration-[160ms] hover:text-slate-950 cursor-pointer"
            >
              重试
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
