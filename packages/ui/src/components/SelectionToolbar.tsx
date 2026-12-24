import React from 'react';
import type { TermEntry } from '@tsl-in-ai/core';

export interface SelectionToolbarProps {
  offlineEntry?: TermEntry | null;
  onExplain: () => void;
  onTranslate: () => void;
  disabled?: boolean;
}

export const SelectionToolbar: React.FC<SelectionToolbarProps> = ({
  offlineEntry,
  onExplain,
  onTranslate,
  disabled = false,
}) => {
  const hasOfflineHit = Boolean(offlineEntry);

  return (
    <div
      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white p-1 shadow-lg"
      role="toolbar"
      aria-label="TSL-in-AI 划选操作"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onExplain}
        title={offlineEntry ? `命中离线词库：${offlineEntry.zhName}` : undefined}
        className={`rounded-full px-3 py-1 text-xs font-medium transition disabled:opacity-50 cursor-pointer ${
          hasOfflineHit
            ? 'bg-indigo-600 text-white hover:bg-indigo-700'
            : 'text-slate-800 hover:bg-indigo-50 hover:text-indigo-700'
        }`}
      >
        {hasOfflineHit ? '词库秒解' : '解释概念'}
      </button>
      <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />
      <button
        type="button"
        disabled={disabled}
        onClick={onTranslate}
        className={`rounded-full px-3 py-1 text-xs font-medium transition disabled:opacity-50 cursor-pointer ${
          hasOfflineHit
            ? 'bg-white text-slate-700 hover:bg-slate-100'
            : 'bg-indigo-600 text-white hover:bg-indigo-700'
        }`}
      >
        AI 精译
      </button>
    </div>
  );
};
