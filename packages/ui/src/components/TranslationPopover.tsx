import React from 'react';
import type { TermEntry } from '@tsl-in-ai/core';

export interface TranslationPopoverProps {
  sourceText: string;
  translation?: string;
  notes?: string;
  matchedTerms: TermEntry[];
  loading?: boolean;
  error?: string;
  onSelectTerm?: (entry: TermEntry) => void;
  onClose?: () => void;
}

export const TranslationPopover: React.FC<TranslationPopoverProps> = ({
  sourceText,
  translation,
  notes,
  matchedTerms,
  loading = false,
  error,
  onSelectTerm,
  onClose,
}) => {
  return (
    <div
      className="w-[420px] max-w-[94vw] rounded-xl border border-slate-200 bg-white/98 p-4 text-left text-slate-900 shadow-xl backdrop-blur-sm"
      role="dialog"
      aria-label="术语校准精译"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
          AI 术语校准精译
        </span>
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

      <p className="mt-2 line-clamp-2 rounded bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-500">
        {sourceText}
      </p>

      <div className="mt-3 text-[13px] leading-relaxed text-slate-800">
        {loading && <p className="text-slate-500">正在结合 AI 术语表翻译…</p>}
        {!loading && error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}
        {!loading && !error && translation && <p>{translation}</p>}
        {!loading && !error && notes && (
          <p className="mt-2 rounded bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 border border-amber-200">
            {notes}
          </p>
        )}
      </div>

      {matchedTerms.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2.5">
          <p className="text-[11px] font-medium text-slate-500">关联术语（点击查看卡片）</p>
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
