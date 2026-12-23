import React from 'react';

export interface SelectionToolbarProps {
  onExplain: () => void;
  onTranslate: () => void;
  disabled?: boolean;
}

export const SelectionToolbar: React.FC<SelectionToolbarProps> = ({
  onExplain,
  onTranslate,
  disabled = false,
}) => {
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
        className="rounded-full px-3 py-1 text-xs font-medium text-slate-800 transition hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 cursor-pointer"
      >
        解释概念
      </button>
      <span className="h-3.5 w-px bg-slate-200" aria-hidden="true" />
      <button
        type="button"
        disabled={disabled}
        onClick={onTranslate}
        className="rounded-full bg-indigo-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
      >
        AI 精译
      </button>
    </div>
  );
};
