import React, { useEffect, useState } from 'react';
import {
  DIFFICULTY_LABELS,
  METRIC_DIRECTION_LABELS,
  TERM_DOMAIN_LABELS,
  type TermEntry,
} from '@tsl-in-ai/core';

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

const DIFFICULTY_BADGE_CLASSES = {
  beginner: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  intermediate: 'bg-sky-50 text-sky-700 border-sky-200',
  frontier: 'bg-violet-50 text-violet-700 border-violet-200',
} as const;

const METRIC_DIRECTION_BADGE_CLASSES = {
  higher: 'bg-teal-50 text-teal-700 border-teal-200',
  lower: 'bg-amber-50 text-amber-700 border-amber-200',
} as const;

export const TermCardSkeleton: React.FC<TermCardSkeletonProps> = ({
  term,
  streamingPreview,
  onCancel,
}) => {
  return (
    <div
      className="w-[360px] max-w-[92vw] rounded-xl border border-slate-200 bg-white/98 p-4 text-left text-slate-900 shadow-xl backdrop-blur-sm"
      role="status"
      aria-live="polite"
      aria-label={`正在解析 ${term}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold text-slate-900">
            正在调用 AI 解析「{term}」…
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {streamingPreview
              ? '正在流式生成结构化卡片，完成后自动缓存'
              : '解释完成后将自动缓存至本地词库'}
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 transition hover:bg-slate-100 cursor-pointer"
          >
            取消
          </button>
        )}
      </div>

      {streamingPreview ? (
        <div className="mt-3 rounded-lg border border-indigo-100 bg-indigo-50/50 px-3 py-2.5 text-xs leading-relaxed text-slate-800 whitespace-pre-wrap">
          {streamingPreview}
          <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-indigo-500 align-middle" />
        </div>
      ) : (
        <div className="mt-3 space-y-2 animate-pulse">
          <div className="flex gap-1.5">
            <div className="h-5 w-20 rounded-full bg-slate-200" />
            <div className="h-5 w-12 rounded-full bg-slate-200" />
          </div>
          <div className="h-3.5 w-full rounded bg-slate-200" />
          <div className="h-3.5 w-5/6 rounded bg-slate-200" />
          <div className="h-10 w-full rounded-lg bg-indigo-100/70" />
        </div>
      )}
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
      className="w-[360px] max-w-[92vw] max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl border border-slate-200 bg-white/98 p-4 text-left text-slate-900 shadow-xl backdrop-blur-sm"
      role="dialog"
      aria-label={`${entry.zhName} ${entry.term}`}
    >
      {/* Navigation bar when tracing prerequisites / related concepts */}
      {canGoBack && onGoBack && (
        <button
          type="button"
          onClick={onGoBack}
          className="mb-2 inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          ← 返回
        </button>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h3 className="text-[15px] font-semibold leading-snug text-slate-900">
              {entry.zhName}
            </h3>
            {entry.source === 'llm-cache' && (
              <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                AI 缓存
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {entry.term}
            {entry.aliases.length > 0 ? ` · ${entry.aliases.join(' / ')}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onTogglePin && (
            <button
              type="button"
              onClick={onTogglePin}
              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                pinned
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
              title={pinned ? '取消固定卡片' : '固定卡片，移出鼠标不自动关闭'}
            >
              {pinned ? '已固定' : '固定'}
            </button>
          )}
          {onMarkMastered && (
            <button
              type="button"
              onClick={() => onMarkMastered(entry.id)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 cursor-pointer"
              title="标记后不再自动加下划线"
            >
              已掌握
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

      {/* Tags */}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
          {TERM_DOMAIN_LABELS[entry.domain]}
        </span>
        <span
          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${DIFFICULTY_BADGE_CLASSES[entry.difficulty]}`}
        >
          {DIFFICULTY_LABELS[entry.difficulty]}
        </span>
        {entry.metricDirection && (
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${METRIC_DIRECTION_BADGE_CLASSES[entry.metricDirection]}`}
          >
            {METRIC_DIRECTION_LABELS[entry.metricDirection]}
          </span>
        )}
      </div>

      {/* Compact layer */}
      <div className="mt-3 space-y-2 text-[13px] leading-relaxed text-slate-700">
        <p>
          <span className="font-semibold text-slate-900">直觉：</span>
          {entry.briefIntuition}
        </p>
        <p>
          <span className="font-semibold text-slate-900">作用：</span>
          {entry.roleInAI}
        </p>
        <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 px-2.5 py-2 text-xs leading-relaxed text-indigo-950">
          <span className="font-semibold text-indigo-800">类比：</span>
          {entry.analogy}
        </div>
      </div>

      {/* Progressive expand toggle */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="mt-3 flex w-full items-center justify-center rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 cursor-pointer"
      >
        {expanded ? '收起深入解析 ▲' : '展开深入（定义 / 机制 / 关联） ▼'}
      </button>

      {/* Expanded layer */}
      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-700">
          <div>
            <p className="font-semibold text-slate-900">严谨定义</p>
            <p className="mt-0.5">{entry.formalDefinition}</p>
          </div>

          {entry.mechanismIntuition && (
            <div>
              <p className="font-semibold text-slate-900">核心机制 / 公式直觉</p>
              <p className="mt-0.5 rounded bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-slate-800">
                {entry.mechanismIntuition}
              </p>
            </div>
          )}

          {entry.prerequisites && entry.prerequisites.length > 0 && (
            <div>
              <p className="font-semibold text-slate-900">前置概念</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {entry.prerequisites.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => onSelectRelated?.(name)}
                    className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer"
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {entry.relatedTerms && entry.relatedTerms.length > 0 && (
            <div>
              <p className="font-semibold text-slate-900">关联概念</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {entry.relatedTerms.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => onSelectRelated?.(name)}
                    className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800 transition hover:bg-sky-100 cursor-pointer"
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
                className="w-full rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                {contextLoading ? '正在结合当前句分析…' : '结合当前句问 AI'}
              </button>

              {(contextExplanation || contextLoading) && !contextError && (
                <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs leading-relaxed text-amber-950 whitespace-pre-wrap">
                  {contextExplanation || '正在生成…'}
                  {contextLoading && contextExplanation && (
                    <span className="ml-1 inline-block h-3 w-1.5 animate-pulse bg-amber-600 align-middle" />
                  )}
                </div>
              )}

              {contextError && (
                <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700 space-y-1.5">
                  <p>{contextError}</p>
                  {onOpenOptions && (
                    <button
                      type="button"
                      onClick={onOpenOptions}
                      className="rounded border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      前往设置
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
