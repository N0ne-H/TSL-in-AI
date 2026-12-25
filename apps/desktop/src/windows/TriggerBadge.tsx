import React from 'react';
import { Sparkles } from 'lucide-react';
import { safeInvoke } from '../utils/tauri';

export const TriggerBadge: React.FC = () => {
  const handleClick = () => {
    void safeInvoke('open_pending_lookup');
  };

  return (
    <div className="flex h-full w-full items-center justify-center p-1">
      <button
        type="button"
        onClick={handleClick}
        className="flex h-7 items-center gap-1.5 rounded-full border border-slate-200/95 bg-white/95 px-3 text-[11px] font-medium tracking-wide text-slate-700 shadow-[0_6px_18px_rgba(15,23,42,0.12)] backdrop-blur-sm transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 active:bg-slate-100 cursor-pointer select-none"
        title="Extract with TSL-in-AI"
      >
        <Sparkles className="h-3 w-3 text-slate-400" />
        <span>Extract</span>
      </button>
    </div>
  );
};
