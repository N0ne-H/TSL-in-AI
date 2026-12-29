import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_GLOSSARY,
  TermMatcher,
  type TermEntry,
} from '@tsl-in-ai/core';
import { Pin, PinOff, Settings, X } from 'lucide-react';
import { LookupSessionView } from '../components/LookupSessionView';
import { desktopStorage } from '../utils/storage';
import { safeInvoke, safeListen } from '../utils/tauri';
import {
  DEFAULT_DESKTOP_SETTINGS,
  type DesktopSettings,
  type LookupPayload,
  type LookupSource,
} from '../utils/types';

const SOURCE_LABELS: Record<LookupSource, string> = {
  selection: '划词查词',
  hotkey: '快捷键查词',
  ocr: '截图 OCR',
  manual: '手动查询',
};

export const LookupPopup: React.FC = () => {
  const [settings, setSettings] = useState<DesktopSettings>(DEFAULT_DESKTOP_SETTINGS);
  const [cachedTerms, setCachedTerms] = useState<Record<string, TermEntry>>({});
  const [payload, setPayload] = useState<LookupPayload | null>(null);
  const [pinned, setPinned] = useState(false);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(false);
  pinnedRef.current = pinned;

  const reloadData = useCallback(async () => {
    const [nextSettings, nextCache] = await Promise.all([
      desktopStorage.getSettings(),
      desktopStorage.getCachedTerms(),
    ]);
    setSettings(nextSettings);
    setCachedTerms(nextCache);
  }, []);

  useEffect(() => {
    void reloadData();

    // Check if a lookup payload was queued while WebView2 was waking up.
    void safeInvoke<LookupPayload | null>('get_pending_popup_payload', undefined, null).then(
      (pending) => {
        if (pending) {
          setPayload((prev) => (prev && prev.nonce === pending.nonce ? prev : pending));
        }
      },
    );

    const cleanups: Array<() => void> = [];
    void safeListen<LookupPayload>('lookup-request', (next) => {
      setPayload(next);
    }).then((fn) => cleanups.push(fn));

    void safeListen('settings-updated', () => {
      void reloadData();
    }).then((fn) => cleanups.push(fn));

    void safeListen('cache-updated', () => {
      void desktopStorage.getCachedTerms().then(setCachedTerms);
    }).then((fn) => cleanups.push(fn));

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [reloadData]);

  // Esc closes popup; blur hides when unpinned (backend enforces 250ms post-show grace).
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl?.dataset?.tslInlineEditor === 'true') {
          return;
        }
        setPinned(false);
        void safeInvoke('hide_popup', { force: true });
      }
    };
    const onBlur = () => {
      if (!pinnedRef.current) {
        void safeInvoke('hide_popup', { force: false });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Auto-resize and clamp popup window to monitor work area whenever content updates.
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    let rafId = 0;
    const syncSize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const width = Math.min(480, Math.max(360, Math.ceil(rect.width + 16)));
        const height = Math.min(660, Math.max(160, Math.ceil(rect.height + 16)));
        void safeInvoke('resize_and_clamp_popup', { width, height });
      });
    };

    const observer = new ResizeObserver(syncSize);
    observer.observe(el);
    syncSize();

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [payload?.nonce]);

  const entriesMap = useMemo(() => {
    const map = new Map<string, TermEntry>();
    for (const entry of [...BUILTIN_GLOSSARY, ...Object.values(cachedTerms)]) {
      map.set(entry.id, entry);
    }
    return map;
  }, [cachedTerms]);

  const matcher = useMemo(() => new TermMatcher(Array.from(entriesMap.values())), [entriesMap]);

  const handleClose = () => {
    setPinned(false);
    void safeInvoke('hide_popup', { force: true });
  };

  const handleOpenSettings = () => {
    void safeInvoke('open_main_tab', { tab: 'settings' });
  };

  return (
    <div className="p-2">
      <div ref={cardRef} className="tsl-surface-in w-fit max-w-[448px] space-y-1.5">
        {/* Slim floating drag bar (no outer card cage around TermCard / TranslationPopover) */}
        <div
          data-tauri-drag-region
          className="flex cursor-move items-center justify-between gap-3 rounded-xl border border-slate-900/[0.09] bg-white/92 px-3 py-1.5 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.14)] backdrop-blur-md select-none"
        >
          <div className="pointer-events-none flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-gradient-to-tr from-[#2f5bea] via-[#0891b2] to-[#d97706]"
            />
            <span className="text-[13px] font-semibold tracking-[-0.015em] text-slate-900">
              TSL-in-AI
            </span>
            {payload && (
              <span className="truncate text-[13px] text-[#526071]">
                · {SOURCE_LABELS[payload.source] ?? '查词'}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              className={`rounded-lg p-1.5 transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none cursor-pointer ${
                pinned
                  ? 'bg-[#2f5bea]/[0.1] text-[#2f5bea]'
                  : 'text-slate-500 hover:bg-slate-900/[0.05] hover:text-slate-900'
              }`}
              title={pinned ? '取消固定（失焦自动隐藏）' : '固定卡片（失焦不关闭）'}
              aria-label={pinned ? '取消固定' : '固定卡片'}
            >
              {pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleOpenSettings}
              className="rounded-lg p-1.5 text-slate-500 transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-slate-900/[0.05] hover:text-slate-900 cursor-pointer"
              title="打开设置"
              aria-label="打开设置"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg p-1.5 text-slate-500 transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              title="关闭 (Esc)"
              aria-label="关闭"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="max-h-[560px] overflow-y-auto">
          {payload ? (
            <LookupSessionView
              query={payload.text}
              source={payload.source}
              nonce={payload.nonce}
              settings={settings}
              entriesMap={entriesMap}
              matcher={matcher}
              pinned={pinned}
              onTogglePin={() => setPinned((p) => !p)}
              onOpenSettings={handleOpenSettings}
              onClose={handleClose}
              onTermCached={(entry) =>
                setCachedTerms((prev) => ({
                  ...prev,
                  [entry.id]: entry,
                }))
              }
            />
          ) : (
            <div className="w-[388px] max-w-[calc(100vw-16px)] rounded-2xl border border-slate-900/[0.09] bg-[#fbfcfe]/96 py-8 text-center text-[13px] text-[#526071] shadow-[0_14px_38px_-12px_rgba(15,23,42,0.14)] backdrop-blur-md">
              等待划词或截图识别内容…
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
