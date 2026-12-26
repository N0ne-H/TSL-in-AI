import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LLMError,
  OpenAICompatibleProvider,
  formatPartialTermPreview,
  type TermEntry,
  type TermMatcher,
} from '@tsl-in-ai/core';
import { TermCard, TermCardSkeleton, TranslationPopover } from '@tsl-in-ai/ui';
import { Check, Copy, Languages, Sparkles } from 'lucide-react';
import { createDesktopFetch } from '../utils/desktopFetch';
import { classifyDesktopQuery } from '../utils/lookupClassifier';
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
}) => {
  const [mode, setMode] = useState<'term' | 'translate'>('term');
  const [state, setState] = useState<ViewState>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fetchImpl = useMemo(() => createDesktopFetch(), []);
  const classified = useMemo(() => classifyDesktopQuery(query, matcher), [query, matcher]);

  const cancelInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => () => cancelInFlight(), [cancelInFlight]);

  const runTermLookup = useCallback(
    async (targetTerm: string, pushHistoryFrom?: TermEntry[]) => {
      cancelInFlight();
      const cleaned = targetTerm.trim();
      if (!cleaned) return;

      const exact = matcher.lookupExact(cleaned);
      if (exact) {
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

  // Trigger fresh lookup when nonce/query changes.
  useEffect(() => {
    if (!classified.cleaned) {
      cancelInFlight();
      setState({ kind: 'idle' });
      return;
    }
    setMode(classified.defaultMode);
    if (classified.defaultMode === 'term') {
      void runTermLookup(classified.cleaned);
    } else {
      void runTranslation(classified.cleaned);
    }
    // Intentionally depend on nonce & cleaned query so re-running same query with new nonce works cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, classified.cleaned]);

  const handleSwitchMode = (nextMode: 'term' | 'translate') => {
    if (!classified.cleaned) return;
    setMode(nextMode);
    if (nextMode === 'term') {
      void runTermLookup(classified.cleaned);
    } else {
      void runTranslation(classified.cleaned);
    }
  };

  const handleSelectRelated = (termName: string) => {
    if (state.kind === 'term') {
      void runTermLookup(termName, [...state.history, state.entry]);
    } else {
      void runTermLookup(termName);
    }
  };

  const handleSelectMatchedTerm = (entry: TermEntry) => {
    cancelInFlight();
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
    return classified.cleaned;
  }, [classified.cleaned, state]);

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

  if (!classified.cleaned || state.kind === 'idle') {
    return null;
  }

  return (
    <div className="space-y-2">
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
                  ? void runTermLookup(classified.cleaned)
                  : void runTranslation(classified.cleaned)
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
