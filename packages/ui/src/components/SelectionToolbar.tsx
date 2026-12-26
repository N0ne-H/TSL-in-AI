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
      className="inline-flex items-center gap-0.5 rounded-full border border-slate-900/[0.1] bg-white/95 p-1 shadow-[0_10px_28px_-8px_rgba(15,23,42,0.18)] backdrop-blur-md"
      role="toolbar"
      aria-label="TSL-in-AI 划选操作"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onExplain}
        title={offlineEntry ? `命中离线词库：${offlineEntry.zhName}` : undefined}
        className={`whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-medium transition-[background-color,color,opacity,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none active:scale-[0.97] disabled:opacity-50 cursor-pointer ${
          hasOfflineHit
            ? 'bg-[#2f5bea] text-white hover:bg-[#2348c7]'
            : 'text-slate-700 hover:bg-slate-900/[0.05] hover:text-slate-950'
        }`}
      >
        {hasOfflineHit ? '词库秒解' : '解释概念'}
      </button>
      <span className="h-4 w-px bg-slate-900/[0.09]" aria-hidden="true" />
      <button
        type="button"
        disabled={disabled}
        onClick={onTranslate}
        className={`whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-medium transition-[background-color,color,opacity,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none active:scale-[0.97] disabled:opacity-50 cursor-pointer ${
          hasOfflineHit
            ? 'text-slate-700 hover:bg-slate-900/[0.05] hover:text-slate-950'
            : 'bg-[#2f5bea] text-white hover:bg-[#2348c7]'
        }`}
      >
        AI 精译
      </button>
    </div>
  );
};
