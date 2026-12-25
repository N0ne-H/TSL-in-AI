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
        const height = Math.min(640, Math.max(150, Math.ceil(rect.height + 16)));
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
      <div
        ref={cardRef}
        className="w-fit max-w-[464px] rounded-2xl border border-slate-200/90 bg-white/98 p-2.5 shadow-2xl shadow-slate-900/20 backdrop-blur"
      >
        {/* Top draggable toolbar */}
        <div
          data-tauri-drag-region
          className="mb-2 flex cursor-move items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 select-none"
        >
          <div className="flex items-center gap-2 pointer-events-none">
            <span className="inline-block h-2 w-2 rounded-full bg-indigo-500" />
            <span className="text-[11px] font-semibold text-slate-700">TSL-in-AI</span>
            {payload && (
              <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                {SOURCE_LABELS[payload.source] ?? '查词'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              className={`rounded-md p-1 transition cursor-pointer ${
                pinned
                  ? 'bg-indigo-100 text-indigo-700'
                  : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
              }`}
              title={pinned ? '取消固定（失焦自动隐藏）' : '固定卡片（失焦不关闭）'}
            >
              {pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleOpenSettings}
              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
              title="打开设置"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="rounded-md p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
              title="关闭 (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="max-h-[540px] overflow-y-auto pr-0.5">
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
            <div className="w-[360px] py-6 text-center text-xs text-slate-500">
              等待划词或截图识别内容…
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
