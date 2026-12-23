import React from 'react';

export interface SitePromptToastProps {
  termCount: number;
  hostname: string;
  onEnableOnce: () => void;
  onTrustSite: () => void;
  onNeverAsk: () => void;
  onDismiss: () => void;
}

export const SitePromptToast: React.FC<SitePromptToastProps> = ({
  termCount,
  hostname,
  onEnableOnce,
  onTrustSite,
  onNeverAsk,
  onDismiss,
}) => {
  return (
    <div
      className="w-[320px] max-w-[calc(100vw-24px)] rounded-xl border border-indigo-200 bg-white/98 p-3.5 text-left text-slate-900 shadow-xl backdrop-blur-sm"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-indigo-700">TSL-in-AI · 智能检测</p>
          <p className="mt-1 text-[13px] leading-snug text-slate-800">
            检测到本页包含 <span className="font-semibold text-indigo-700">{termCount}</span> 个 AI 术语
          </p>
          {hostname && (
            <p className="mt-0.5 truncate text-[11px] text-slate-500">{hostname}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-md px-1.5 py-0.5 text-sm text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
          aria-label="忽略提示"
        >
          ×
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onEnableOnce}
          className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-indigo-700 cursor-pointer"
        >
          仅本次开启
        </button>
        <button
          type="button"
          onClick={onTrustSite}
          className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 cursor-pointer"
        >
          信任此站
        </button>
        <button
          type="button"
          onClick={onNeverAsk}
          className="ml-auto rounded-lg px-2 py-1 text-[11px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
        >
          不再提示
        </button>
      </div>
    </div>
  );
};
