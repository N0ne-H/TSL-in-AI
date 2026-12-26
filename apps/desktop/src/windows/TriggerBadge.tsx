import React from 'react';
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
        className="flex h-[30px] items-center gap-1.5 rounded-full border border-slate-900/[0.11] bg-white/95 px-3.5 text-[13px] font-medium tracking-[-0.01em] text-slate-800 shadow-[0_8px_22px_-6px_rgba(15,23,42,0.18)] backdrop-blur-md transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:border-slate-900/[0.2] hover:bg-[#fbfcfe] hover:text-slate-950 active:scale-[0.97] cursor-pointer select-none whitespace-nowrap"
        title="Extract with TSL-in-AI"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-2 w-2 rounded-full bg-gradient-to-tr from-[#2f5bea] via-[#0891b2] to-[#d97706]"
        />
        <span>Extract</span>
      </button>
    </div>
  );
};
