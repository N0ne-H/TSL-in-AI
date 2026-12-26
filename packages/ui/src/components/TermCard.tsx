import React, { useEffect, useState } from 'react';
import {
  DIFFICULTY_LABELS,
  METRIC_DIRECTION_LABELS,
  TERM_DOMAIN_LABELS,
  type TermEntry,
} from '@tsl-in-ai/core';
import { MathGlyphFlowBackground } from './MathGlyphFlowBackground';

export interface TermCardProps {
  entry: TermEntry;
  contextSentence?: string;
  contextExplanation?: string;
  contextLoading?: boolean;
  contextError?: string;
  pinned?: boolean;
  canGoBack?: boolean;
  onTogglePin?: () => void;
  onGoBack?: () => void;
  onMarkMastered?: (id: string) => void;
  onSelectRelated?: (termName: string) => void;
  onAskContext?: (entry: TermEntry, sentence: string) => void;
  onOpenOptions?: () => void;
  onClose?: () => void;
}

export interface TermCardSkeletonProps {
  term: string;
  streamingPreview?: string;
  onCancel?: () => void;
}

const METRIC_DIRECTION_TEXT_CLASSES = {
  higher: 'text-teal-700',
  lower: 'text-amber-700',
} as const;

const GHOST_ACTION_CLASS =
  'rounded-lg border border-transparent px-2 py-1 text-[13px] font-medium text-slate-600 transition-[background-color,border-color,color,transform] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.05] hover:text-slate-950 active:scale-[0.98] cursor-pointer';

export const TermCardSkeleton: React.FC<TermCardSkeletonProps> = ({
  term,
  streamingPreview,
  onCancel,
}) => {
  return (
    <div
      className="relative overflow-hidden w-[388px] max-w-[min(388px,calc(100vw-16px))] rounded-2xl border border-slate-900/[0.09] bg-[#fbfcfe]/96 text-left text-slate-900 shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.04)] backdrop-blur-md"
      role="status"
      aria-live="polite"
      aria-label={`正在解析 ${term}`}
    >
      <MathGlyphFlowBackground variant="card" />
      <div className="relative z-10 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="break-words text-[16px] font-semibold leading-snug tracking-[-0.015em] text-slate-950">
              正在解析「{term}」…
            </h3>
            <p className="mt-1 text-[13px] leading-relaxed text-[#526071]">
              {streamingPreview
                ? '流式生成中，完成后自动缓存至本地'
                : '解析完成后自动缓存至本地词库'}
            </p>
          </div>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="shrink-0 rounded-lg border border-slate-900/[0.1] bg-white/80 px-2.5 py-1 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-slate-900/[0.18] hover:bg-white hover:text-slate-950 cursor-pointer"
            >
              取消
            </button>
          )}
        </div>

        {streamingPreview ? (
          <div className="mt-4 border-l-2 border-[#2f5bea]/50 pl-3 py-0.5 text-[14px] leading-[1.65] text-slate-800 whitespace-pre-wrap break-words">
            {streamingPreview}
            <span className="ml-1 inline-block h-4 w-1 animate-pulse rounded-sm bg-[#2f5bea] align-middle motion-reduce:animate-none" />
          </div>
        ) : (
          <div className="mt-4 space-y-2.5 animate-pulse motion-reduce:animate-none">
            <div className="h-3.5 w-2/5 rounded bg-slate-200/80" />
            <div className="h-3.5 w-full rounded bg-slate-200/75" />
            <div className="h-3.5 w-5/6 rounded bg-slate-200/75" />
            <div className="mt-3 h-10 w-full rounded-lg bg-[#2f5bea]/[0.07]" />
          </div>
        )}
      </div>
    </div>
  );
};

export const TermCard: React.FC<TermCardProps> = ({
  entry,
  contextSentence,
  contextExplanation,
  contextLoading = false,
  contextError,
  pinned = false,
  canGoBack = false,
  onTogglePin,
  onGoBack,
  onMarkMastered,
  onSelectRelated,
  onAskContext,
  onOpenOptions,
  onClose,
}) => {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [entry.id]);

  return (
    <div
      className="relative overflow-hidden w-[388px] max-w-[min(388px,calc(100vw-16px))] max-h-[calc(100vh-24px)] rounded-2xl border border-slate-900/[0.09] bg-[#fbfcfe]/96 text-left text-slate-900 shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.04)] backdrop-blur-md"
      role="dialog"
      aria-label={`${entry.zhName} ${entry.term}`}
    >
      <MathGlyphFlowBackground variant="card" />

      <div className="relative z-10 max-h-[calc(100vh-26px)] overflow-y-auto p-5">
        {/* Back button when tracing prerequisite / related concepts */}
        {canGoBack && onGoBack && (
          <button
            type="button"
            onClick={onGoBack}
            className="mb-2.5 inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[13px] font-medium text-[#526071] transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.05] hover:text-slate-950 cursor-pointer"
          >
            ← 返回
          </button>
        )}

        {/* Header */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0">
            <h3 className="break-words text-[16px] font-semibold leading-snug tracking-[-0.015em] text-slate-950">
              {entry.zhName}
            </h3>
            <p className="mt-1 break-words text-[13px] leading-snug text-[#526071]">
              {entry.term}
              {entry.aliases.length > 0 ? ` · ${entry.aliases.join(' / ')}` : ''}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {onTogglePin && (
              <button
                type="button"
                onClick={onTogglePin}
                className={
                  pinned
                    ? 'rounded-lg border border-[#2f5bea]/25 bg-[#2f5bea]/[0.08] px-2 py-1 text-[13px] font-medium text-[#2f5bea] transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2f5bea]/[0.13] cursor-pointer'
                    : GHOST_ACTION_CLASS
                }
                title={pinned ? '取消固定卡片' : '固定卡片，移出鼠标不自动关闭'}
              >
                {pinned ? '已固定' : '固定'}
              </button>
            )}
            {onMarkMastered && (
              <button
                type="button"
                onClick={() => onMarkMastered(entry.id)}
                className="rounded-lg border border-transparent px-2 py-1 text-[13px] font-medium text-slate-600 transition-[background-color,color,transform] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-emerald-50 hover:text-emerald-700 active:scale-[0.98] cursor-pointer"
                title="标记后不再自动加下划线"
              >
                已掌握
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

        {/* Clean typographic metadata row (zero non-interactive pill clutter) */}
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-slate-900/[0.07] pb-3 text-[13px] text-[#526071]">
          <span>{TERM_DOMAIN_LABELS[entry.domain]}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span>{DIFFICULTY_LABELS[entry.difficulty]}</span>
          {entry.metricDirection && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className={`font-medium ${METRIC_DIRECTION_TEXT_CLASSES[entry.metricDirection]}`}>
                {METRIC_DIRECTION_LABELS[entry.metricDirection]}
              </span>
            </>
          )}
          {entry.source === 'llm-cache' && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="font-medium text-amber-700">AI 缓存</span>
            </>
          )}
        </p>

        {/* Compact reading layer */}
        <div className="mt-3.5 space-y-2.5 text-[14px] leading-[1.65] text-slate-700">
          <p className="break-words">
            <span className="font-semibold text-slate-950">直觉：</span>
            {entry.briefIntuition}
          </p>
          <p className="break-words">
            <span className="font-semibold text-slate-950">作用：</span>
            {entry.roleInAI}
          </p>
          <blockquote className="break-words border-l-2 border-[#2f5bea]/45 py-0.5 pl-3 text-[14px] leading-[1.65] text-slate-700">
            <span className="font-semibold text-slate-900">类比：</span>
            {entry.analogy}
          </blockquote>
        </div>

        {/* Progressive disclosure toggle */}
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="mt-4 flex w-full items-center justify-between rounded-xl border border-slate-900/[0.08] bg-white/75 px-3 py-2 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-slate-900/[0.15] hover:bg-white hover:text-slate-950 cursor-pointer"
        >
          <span>{expanded ? '收起深入解析' : '展开定义、机制与关联'}</span>
          <span
            aria-hidden="true"
            className={`inline-block text-slate-400 transition-transform duration-[200ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              expanded ? 'rotate-180' : 'rotate-0'
            }`}
          >
            ▾
          </span>
        </button>

        {/* Smooth grid-row collapsible deep-dive layer */}
        <div
          className={`grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="overflow-hidden">
            <div className="mt-3.5 space-y-3 border-t border-slate-900/[0.07] pt-3.5 text-[14px] leading-[1.65] text-slate-700">
              <div>
                <p className="text-[13px] font-semibold text-slate-950">严谨定义</p>
                <p className="mt-1 break-words">{entry.formalDefinition}</p>
              </div>

              {entry.mechanismIntuition && (
                <div>
                  <p className="text-[13px] font-semibold text-slate-950">核心机制与公式直觉</p>
                  <p className="mt-1.5 overflow-x-auto break-words border-l-2 border-slate-300 bg-slate-900/[0.03] px-3 py-2 text-[13px] leading-relaxed text-slate-800">
                    {entry.mechanismIntuition}
                  </p>
                </div>
              )}

              {entry.prerequisites && entry.prerequisites.length > 0 && (
                <div>
                  <p className="text-[13px] font-semibold text-slate-950">前置概念</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {entry.prerequisites.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => onSelectRelated?.(name)}
                        className="rounded-full border border-slate-900/[0.1] bg-white/85 px-2.5 py-0.5 text-[13px] font-medium text-slate-700 transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-[#2f5bea]/35 hover:bg-[#2f5bea]/[0.06] hover:text-[#2f5bea] cursor-pointer"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {entry.relatedTerms && entry.relatedTerms.length > 0 && (
                <div>
                  <p className="text-[13px] font-semibold text-slate-950">关联概念</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {entry.relatedTerms.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => onSelectRelated?.(name)}
                        className="rounded-full border border-[#2f5bea]/20 bg-[#2f5bea]/[0.05] px-2.5 py-0.5 text-[13px] font-medium text-[#2f5bea] transition-[background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-[#2f5bea]/40 hover:bg-[#2f5bea]/[0.1] cursor-pointer"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {contextSentence && onAskContext && (
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={contextLoading}
                    onClick={() => onAskContext(entry, contextSentence)}
                    className="w-full rounded-xl bg-[#2f5bea] px-3.5 py-2 text-[13px] font-medium text-white transition-[background-color,opacity,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                  >
                    {contextLoading ? '正在结合当前句分析…' : '结合当前句问 AI'}
                  </button>

                  {(contextExplanation || contextLoading) && !contextError && (
                    <div className="mt-2.5 border-l-2 border-amber-400/80 pl-3 py-1 text-[14px] leading-[1.65] text-slate-800 whitespace-pre-wrap break-words">
                      {contextExplanation || '正在生成…'}
                      {contextLoading && contextExplanation && (
                        <span className="ml-1 inline-block h-3.5 w-1 animate-pulse rounded-sm bg-amber-600 align-middle motion-reduce:animate-none" />
                      )}
                    </div>
                  )}

                  {contextError && (
                    <div className="mt-2.5 border-l-2 border-rose-400 pl-3 py-1 text-[13px] text-rose-700 space-y-1.5">
                      <p className="break-words">{contextError}</p>
                      {onOpenOptions && (
                        <button
                          type="button"
                          onClick={onOpenOptions}
                          className="font-medium text-rose-700 underline underline-offset-2 transition-colors duration-[160ms] hover:text-rose-900 cursor-pointer"
                        >
                          前往设置
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
