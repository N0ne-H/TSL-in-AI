import React from 'react';
import { MathGlyphFlowBackground } from './MathGlyphFlowBackground';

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
      className="relative overflow-hidden w-[340px] max-w-[calc(100vw-24px)] rounded-2xl border border-slate-900/[0.09] bg-[#fbfcfe]/96 text-left text-slate-900 shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.04)] backdrop-blur-md"
      role="status"
      aria-live="polite"
    >
      <MathGlyphFlowBackground variant="card" />

      <div className="relative z-10 p-4">
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-[14px] font-medium leading-snug text-slate-900">
              本页检测到{' '}
              <span className="font-semibold tabular-nums text-[#2f5bea]">{termCount}</span>{' '}
              个 AI 术语
            </p>
            {hostname && (
              <p className="mt-0.5 truncate text-[13px] text-[#526071]">{hostname}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="shrink-0 rounded-lg px-1.5 py-0.5 text-[16px] leading-none text-slate-400 transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.06] hover:text-slate-800 cursor-pointer"
            aria-label="忽略提示"
          >
            ×
          </button>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-3 text-[13px]">
          <button
            type="button"
            onClick={onEnableOnce}
            className="rounded-lg bg-[#2f5bea] px-3 py-1.5 font-medium text-white transition-[background-color,transform] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-[#2348c7] active:scale-[0.98] cursor-pointer"
          >
            仅本次开启
          </button>
          <button
            type="button"
            onClick={onTrustSite}
            className="font-medium text-slate-700 transition-colors duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:text-[#2f5bea] cursor-pointer"
          >
            信任此站
          </button>
          <button
            type="button"
            onClick={onNeverAsk}
            className="ml-auto text-[#526071] transition-colors duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:text-slate-900 cursor-pointer"
          >
            不再提示
          </button>
        </div>
      </div>
    </div>
  );
};
