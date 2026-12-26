import React from 'react';
import type { TermEntry } from '@tsl-in-ai/core';
import { MathGlyphFlowBackground } from './MathGlyphFlowBackground';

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
      className="relative overflow-hidden w-[420px] max-w-[min(420px,calc(100vw-16px))] max-h-[calc(100vh-24px)] rounded-2xl border border-slate-900/[0.09] bg-[#fbfcfe]/96 text-left text-slate-900 shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.04)] backdrop-blur-md"
      role="dialog"
      aria-label="术语校准精译"
    >
      <MathGlyphFlowBackground variant="card" />

      <div className="relative z-10 max-h-[calc(100vh-26px)] overflow-y-auto p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-baseline gap-2">
            <h3 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-slate-950">
              {offlineInstant ? '离线词库秒解' : '术语校准精译'}
            </h3>
            {isBusy && !error && (
              <span className="shrink-0 text-[13px] font-medium text-[#2f5bea]">
                生成中…
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {offlineInstant && onForceAiTranslate && (
              <button
                type="button"
                onClick={onForceAiTranslate}
                className="rounded-lg border border-slate-900/[0.09] bg-white/80 px-2.5 py-1 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-[#2f5bea]/35 hover:bg-white hover:text-[#2f5bea] cursor-pointer"
              >
                仍由 AI 精译
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-1.5 py-0.5 text-[16px] leading-none text-slate-400 transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.06] hover:text-slate-800 cursor-pointer"
                aria-label="关闭"
              >
                ×
              </button>
            )}
          </div>
        </div>

        <blockquote className="mt-3 line-clamp-3 break-words border-l-2 border-slate-300/90 pl-3 text-[13px] leading-[1.55] text-[#526071]">
          {sourceText}
        </blockquote>

        <div className="mt-3.5 text-[14px] leading-[1.7] text-slate-800">
          {error ? (
            <div className="border-l-2 border-rose-400 pl-3 py-0.5 text-[14px] text-rose-700 space-y-2">
              <p className="break-words">{error}</p>
              {(onOpenOptions || onRetry) && (
                <div className="flex flex-wrap items-center gap-3 text-[13px]">
                  {canOpenOptions && onOpenOptions && (
                    <button
                      type="button"
                      onClick={onOpenOptions}
                      className="rounded-lg bg-[#2f5bea] px-3 py-1 font-medium text-white transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] cursor-pointer"
                    >
                      前往设置
                    </button>
                  )}
                  {onRetry && (
                    <button
                      type="button"
                      onClick={onRetry}
                      className="font-medium text-rose-700 underline underline-offset-2 transition-colors duration-[160ms] hover:text-rose-900 cursor-pointer"
                    >
                      重试
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : translation ? (
            <p className="whitespace-pre-wrap break-words">
              {translation}
              {isBusy && (
                <span className="ml-1 inline-block h-4 w-1 animate-pulse rounded-sm bg-[#2f5bea] align-middle motion-reduce:animate-none" />
              )}
            </p>
          ) : loading ? (
            <p className="text-[#526071]">正在结合 AI 术语表翻译…</p>
          ) : null}

          {!error && !isBusy && notes && (
            <p className="mt-3 break-words border-l-2 border-amber-400/80 pl-3 text-[13px] leading-[1.6] text-amber-900">
              {notes}
            </p>
          )}
        </div>

        {/* Matched local glossary terms rendered immediately regardless of LLM state */}
        {matchedTerms.length > 0 && (
          <div className="mt-4 border-t border-slate-900/[0.07] pt-3">
            <p className="text-[13px] font-medium text-[#526071]">
              关联术语（点击查看卡片）
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {matchedTerms.map((term) => (
                <button
                  key={term.id}
                  type="button"
                  onClick={() => onSelectTerm?.(term)}
                  className="max-w-full truncate rounded-full border border-[#2f5bea]/20 bg-[#2f5bea]/[0.05] px-2.5 py-0.5 text-[13px] font-medium text-[#2f5bea] transition-[background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-[#2f5bea]/40 hover:bg-[#2f5bea]/[0.11] cursor-pointer"
                >
                  {term.term} · {term.zhName}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
