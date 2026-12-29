import React, { useEffect, useState } from 'react';
import { safeInvoke, safeListen } from '../utils/tauri';
import type { SnipReadyPayload } from '../utils/types';

interface DragBox {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export const SnipOverlay: React.FC = () => {
  const [snapshot, setSnapshot] = useState<SnipReadyPayload | null>(null);
  const [drag, setDrag] = useState<DragBox | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void safeInvoke<SnipReadyPayload | null>('get_pending_snip_payload', undefined, null).then(
      (pending) => {
        if (pending) {
          setSnapshot(pending);
          setDrag(null);
          setBusy(false);
        }
      },
    );

    let unlisten: (() => void) | undefined;
    void safeListen<SnipReadyPayload>('snip-ready', (next) => {
      setSnapshot(next);
      setDrag(null);
      setBusy(false);
    }).then((fn) => {
      unlisten = fn;
    });

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        void safeInvoke('cancel_snip');
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      unlisten?.();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const rect = drag
    ? {
        x: Math.min(drag.startX, drag.currentX),
        y: Math.min(drag.startY, drag.currentY),
        w: Math.abs(drag.currentX - drag.startX),
        h: Math.abs(drag.currentY - drag.startY),
      }
    : null;

  const handleMouseDown = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (busy) return;
    if (ev.button === 2) {
      ev.preventDefault();
      void safeInvoke('cancel_snip');
      return;
    }
    if (ev.button !== 0) return;
    setDrag({
      startX: ev.clientX,
      startY: ev.clientY,
      currentX: ev.clientX,
      currentY: ev.clientY,
    });
  };

  const handleMouseMove = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!drag || busy) return;
    setDrag((prev) => (prev ? { ...prev, currentX: ev.clientX, currentY: ev.clientY } : null));
  };

  const handleMouseUp = async () => {
    if (!drag || !rect || busy) return;
    setDrag(null);

    if (rect.w < 10 || rect.h < 10) {
      return;
    }

    const viewW = Math.max(window.innerWidth, 1);
    const viewH = Math.max(window.innerHeight, 1);
    setBusy(true);
    try {
      await safeInvoke('run_snip_ocr', {
        xRatio: rect.x / viewW,
        yRatio: rect.y / viewH,
        wRatio: rect.w / viewW,
        hRatio: rect.h / viewH,
      });
    } catch {
      // Backend hides snip window and emits desktop-toast on failure.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-slate-950 cursor-crosshair select-none"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={() => void handleMouseUp()}
      onContextMenu={(ev) => {
        ev.preventDefault();
        void safeInvoke('cancel_snip');
      }}
    >
      {snapshot && (
        <img
          src={snapshot.imageDataUrl}
          alt="截图底图"
          draggable={false}
          className="pointer-events-none h-full w-full object-fill"
        />
      )}

      {/* Dim overlay when not actively cutting out a region */}
      {!rect && <div className="pointer-events-none absolute inset-0 bg-slate-950/35" />}

      {/* Clear selection cutout using box-shadow mask */}
      {rect && (
        <div
          className="pointer-events-none absolute border-2 border-[#2f5bea] bg-transparent"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
            boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.48)',
          }}
        >
          <span className="absolute -top-7 left-0 rounded-md bg-[#2f5bea] px-1.5 py-0.5 text-[12px] font-medium tabular-nums text-white shadow-sm">
            {Math.round(rect.w)} × {Math.round(rect.h)}
          </span>
        </div>
      )}

      {/* Top instruction badge */}
      <div className="pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 rounded-full border border-white/20 bg-slate-900/86 px-4 py-1.5 text-[13px] font-medium text-white shadow-xl backdrop-blur-md">
        {busy ? '正在使用 Windows 本地离线 OCR 识别…' : '拖动框选要识别的英文/公式说明区域 · Esc 或右键取消'}
      </div>
    </div>
  );
};
