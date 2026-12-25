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
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/90 p-0.5">
            <button
              type="button"
              onClick={() => handleSwitchMode('term')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                mode === 'term'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              查作术语
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('translate')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                mode === 'translate'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Languages className="h-3 w-3" />
              整句精译
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
            title="复制当前结果"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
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
        <div className="w-[380px] max-w-full rounded-xl border border-rose-200 bg-white p-4 text-left shadow-sm">
          <p className="text-xs font-semibold text-rose-700">无法完成解析</p>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{state.message}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {state.canOpenOptions && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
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
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
            >
              重试
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
