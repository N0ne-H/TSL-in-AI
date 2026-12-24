import React from 'react';
import type { TermEntry } from '@tsl-in-ai/core';

export interface TranslationPopoverProps {
  sourceText: string;
  translation?: string;
  notes?: string;
  matchedTerms: TermEntry[];
  loading?: boolean;
  streaming?: boolean;
  offlineInstant?: boolean;
  error?: string;
  canOpenOptions?: boolean;
  onSelectTerm?: (entry: TermEntry) => void;
  onForceAiTranslate?: () => void;
  onOpenOptions?: () => void;
  onRetry?: () => void;
  onClose?: () => void;
}

export const TranslationPopover: React.FC<TranslationPopoverProps> = ({
  sourceText,
  translation,
  notes,
  matchedTerms,
  loading = false,
  streaming = false,
  offlineInstant = false,
  error,
  canOpenOptions = false,
  onSelectTerm,
  onForceAiTranslate,
  onOpenOptions,
  onRetry,
  onClose,
}) => {
  const isBusy = loading || streaming;

  return (
    <div
      className="w-[420px] max-w-[94vw] max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl border border-slate-200 bg-white/98 p-4 text-left text-slate-900 shadow-xl backdrop-blur-sm"
      role="dialog"
      aria-label="术语校准精译"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {offlineInstant ? (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              离线词库秒解
            </span>
          ) : (
            <span className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              AI 术语校准精译
            </span>
          )}
          {isBusy && !error && (
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-600">
              生成中…
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {offlineInstant && onForceAiTranslate && (
            <button
              type="button"
              onClick={onForceAiTranslate}
              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
            >
              仍由 AI 精译
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-1.5 py-0.5 text-sm text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              aria-label="关闭"
            >
              ×
            </button>
          )}
        </div>
      </div>

      <p className="mt-2 line-clamp-2 rounded bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-500">
        {sourceText}
      </p>

      <div className="mt-3 text-[13px] leading-relaxed text-slate-800">
        {error ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 space-y-2">
            <p>{error}</p>
            {(onOpenOptions || onRetry) && (
              <div className="flex flex-wrap gap-1.5">
                {canOpenOptions && onOpenOptions && (
                  <button
                    type="button"
                    onClick={onOpenOptions}
                    className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-700 cursor-pointer"
                  >
                    前往设置
                  </button>
                )}
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-100 cursor-pointer"
                  >
                    重试
                  </button>
                )}
              </div>
            )}
          </div>
        ) : translation ? (
          <p className="whitespace-pre-wrap">
            {translation}
            {isBusy && (
              <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-indigo-500 align-middle" />
            )}
          </p>
        ) : loading ? (
          <p className="text-slate-500">正在结合 AI 术语表翻译…</p>
        ) : null}

        {!error && !isBusy && notes && (
          <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
            {notes}
          </p>
        )}
      </div>

      {/* Render matched local glossary terms immediately regardless of LLM state */}
      {matchedTerms.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2.5">
          <p className="text-[11px] font-medium text-slate-500">
            关联术语（点击立即查看卡片）
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {matchedTerms.map((term) => (
              <button
                key={term.id}
                type="button"
                onClick={() => onSelectTerm?.(term)}
                className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-800 transition hover:bg-indigo-100 cursor-pointer"
              >
                {term.term} · {term.zhName}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
