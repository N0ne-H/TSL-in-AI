import React from 'react';
import { Sparkles } from 'lucide-react';
import { safeInvoke } from '../utils/tauri';

export const TriggerBadge: React.FC = () => {
  const handleClick = () => {
    void safeInvoke('open_pending_lookup');
  };

  return (
    <div className="flex h-full w-full items-center justify-center p-0.5">
      <button
        type="button"
        onClick={handleClick}
        className="flex h-8 items-center gap-1.5 rounded-full border border-indigo-400/70 bg-gradient-to-r from-indigo-600 to-indigo-700 px-3 text-xs font-semibold text-white shadow-lg shadow-indigo-900/30 transition hover:scale-[1.03] hover:from-indigo-500 hover:to-indigo-600 active:scale-95 cursor-pointer select-none"
        title="点击用 TSL-in-AI 查询选中内容"
      >
        <Sparkles className="h-3.5 w-3.5 text-sky-300" />
        <span>AI 查</span>
      </button>
    </div>
  );
};
