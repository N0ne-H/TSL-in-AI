import React, { useEffect, useRef } from 'react';

export interface MathGlyphFlowBackgroundProps {
  variant?: 'workspace' | 'card';
  className?: string;
}

const GLYPHS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '-', '*', '/', '='] as const;

// Multi-hue chromatic palette adapted for crisp light gallery surfaces.
const PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [37, 99, 235],  // cobalt blue
  [8, 145, 178],  // cyan
  [5, 150, 105],  // emerald
  [217, 119, 6],  // amber
  [225, 29, 72],  // rose
  [124, 58, 237], // violet
];

interface ClusterDef {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  speedX: number;
  speedY: number;
  phase: number;
  colorIndex: number;
  strength: number;
}

const WORKSPACE_CLUSTERS: readonly ClusterDef[] = [
  { cx: 0.72, cy: 0.24, rx: 0.34, ry: 0.32, speedX: 0.17, speedY: 0.13, phase: 0.4, colorIndex: 3, strength: 1.0 },
  { cx: 0.2, cy: 0.78, rx: 0.32, ry: 0.3, speedX: 0.14, speedY: 0.19, phase: 2.1, colorIndex: 1, strength: 0.95 },
  { cx: 0.56, cy: 0.54, rx: 0.28, ry: 0.26, speedX: 0.12, speedY: 0.16, phase: 4.0, colorIndex: 2, strength: 0.85 },
  { cx: 0.16, cy: 0.22, rx: 0.26, ry: 0.26, speedX: 0.19, speedY: 0.11, phase: 1.2, colorIndex: 0, strength: 0.8 },
  { cx: 0.85, cy: 0.78, rx: 0.28, ry: 0.26, speedX: 0.15, speedY: 0.14, phase: 5.2, colorIndex: 5, strength: 0.8 },
  { cx: 0.42, cy: 0.16, rx: 0.22, ry: 0.22, speedX: 0.18, speedY: 0.15, phase: 3.1, colorIndex: 4, strength: 0.65 },
];

const CARD_CLUSTERS: readonly ClusterDef[] = [
  { cx: 0.84, cy: 0.16, rx: 0.44, ry: 0.38, speedX: 0.16, speedY: 0.14, phase: 0.6, colorIndex: 3, strength: 1.0 },
  { cx: 0.14, cy: 0.86, rx: 0.42, ry: 0.36, speedX: 0.13, speedY: 0.18, phase: 2.4, colorIndex: 1, strength: 0.95 },
  { cx: 0.9, cy: 0.82, rx: 0.34, ry: 0.3, speedX: 0.15, speedY: 0.12, phase: 4.2, colorIndex: 0, strength: 0.85 },
  { cx: 0.12, cy: 0.14, rx: 0.32, ry: 0.28, speedX: 0.18, speedY: 0.13, phase: 1.7, colorIndex: 5, strength: 0.75 },
];

function hashCell(col: number, row: number): number {
  let n = Math.imul(col + 37, 374761393) + Math.imul(row + 91, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return (n ^ (n >>> 16)) >>> 0;
}

export const MathGlyphFlowBackground: React.FC<MathGlyphFlowBackgroundProps> = ({
  variant = 'workspace',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isCard = variant === 'card';
    const cellW = isCard ? 18 : 22;
    const cellH = isCard ? 18 : 22;
    const fontSize = isCard ? 11 : 12;
    const clusters = isCard ? CARD_CLUSTERS : WORKSPACE_CLUSTERS;

    const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let prefersReduced = reducedMotionQuery?.matches ?? false;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let lastDrawTime = 0;
    let startTime = performance.now();

    const syncSize = () => {
      const parent = canvas.parentElement;
      const nextW = Math.max(1, Math.round(parent?.clientWidth ?? canvas.clientWidth ?? 1));
      const nextH = Math.max(1, Math.round(parent?.clientHeight ?? canvas.clientHeight ?? 1));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (nextW === width && nextH === height && nextDpr === dpr) return false;
      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      return true;
    };

    const drawFrame = (now: number) => {
      if (width <= 1 || height <= 1) return;
      const t = (now - startTime) * 0.001;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Compute current drifting cluster positions.
      const activeClusters = clusters.map((c) => {
        const px = (c.cx + Math.sin(t * c.speedX + c.phase) * 0.085) * width;
        const py = (c.cy + Math.cos(t * c.speedY + c.phase * 1.3) * 0.075) * height;
        const rx = Math.max(60, c.rx * width);
        const ry = Math.max(60, c.ry * height);
        const [r, g, b] = PALETTE[c.colorIndex]!;
        return { px, py, rx, ry, r, g, b, strength: c.strength };
      });

      // Soft ambient pastel blooms evoking the glowing clouds in the reference image on a light base.
      for (const cl of activeClusters) {
        const radius = Math.max(cl.rx, cl.ry);
        const grad = ctx.createRadialGradient(cl.px, cl.py, 0, cl.px, cl.py, radius);
        const bloomAlpha = (isCard ? 0.11 : 0.14) * cl.strength;
        grad.addColorStop(0, `rgba(${cl.r}, ${cl.g}, ${cl.b}, ${bloomAlpha.toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${cl.r}, ${cl.g}, ${cl.b}, ${(bloomAlpha * 0.35).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${cl.r}, ${cl.g}, ${cl.b}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      // Faint architectural grid lines inspired by the reference texture.
      ctx.strokeStyle = isCard ? 'rgba(15, 23, 42, 0.024)' : 'rgba(15, 23, 42, 0.028)';
      ctx.lineWidth = 1;
      const stepGrid = isCard ? 90 : 110;
      ctx.beginPath();
      for (let gx = stepGrid; gx < width; gx += stepGrid) {
        ctx.moveTo(gx + 0.5, 0);
        ctx.lineTo(gx + 0.5, height);
      }
      for (let gy = stepGrid; gy < height; gy += stepGrid) {
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(width, gy + 0.5);
      }
      ctx.stroke();

      // Flowing grid of colorful digits and +-*/= operators.
      ctx.font = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const cols = Math.ceil(width / cellW) + 1;
      const rows = Math.ceil(height / cellH) + 1;
      const rawX = prefersReduced ? 0 : t * 9;
      const rawY = prefersReduced ? 0 : t * 4.5;
      const cellShiftX = Math.floor(rawX / cellW);
      const cellShiftY = Math.floor(rawY / cellH);
      const driftX = rawX - cellShiftX * cellW;
      const driftY = rawY - cellShiftY * cellH;
      const halfW = width * 0.5;
      const halfH = height * 0.5;

      for (let row = -1; row < rows; row += 1) {
        const yBase = row * cellH + driftY;
        const vRow = row - cellShiftY;
        for (let col = -1; col < cols; col += 1) {
          const xBase = col * cellW + driftX;
          const vCol = col - cellShiftX;
          const seed = hashCell(vCol, vRow);

          // Leave gentle breathing gaps for organic texture rather than a solid wall of text.
          const keepRoll = (seed & 0xff) / 255;
          if (keepRoll < 0.22) continue;

          // Subtle wave offset per glyph for a flowing current feel.
          const wave = Math.sin(t * 0.7 + vCol * 0.35 + vRow * 0.25);
          const x = xBase + wave * (isCard ? 1.5 : 2.2);
          const y = yBase + Math.cos(t * 0.55 + vRow * 0.32 - vCol * 0.2) * (isCard ? 1.2 : 1.8);

          // Find strongest nearby color cluster influence.
          let maxInfluence = 0;
          let cr = PALETTE[seed % PALETTE.length]![0];
          let cg = PALETTE[seed % PALETTE.length]![1];
          let cb = PALETTE[seed % PALETTE.length]![2];
          let clusterR = cr;
          let clusterG = cg;
          let clusterB = cb;

          for (const cl of activeClusters) {
            const dx = (x - cl.px) / cl.rx;
            const dy = (y - cl.py) / cl.ry;
            const distSq = dx * dx + dy * dy;
            if (distSq < 1.0) {
              const inf = (1.0 - distSq) * cl.strength;
              if (inf > maxInfluence) {
                maxInfluence = inf;
                clusterR = cl.r;
                clusterG = cl.g;
                clusterB = cl.b;
              }
            }
          }

          // Blend individual random colorful glyph hue with local cluster glow.
          if (maxInfluence > 0.05) {
            const blend = Math.min(0.62, maxInfluence * 0.7);
            cr = Math.round(cr * (1 - blend) + clusterR * blend);
            cg = Math.round(cg * (1 - blend) + clusterG * blend);
            cb = Math.round(cb * (1 - blend) + clusterB * blend);
          }

          // Card variant clears the central reading area so foreground prose remains ultra-crisp.
          let zoneMask = 1.0;
          if (isCard) {
            const nx = (x - halfW) / halfW;
            const ny = (y - halfH) / halfH;
            const centerDist = Math.sqrt(nx * nx + ny * ny);
            // Smooth ramp: near 0.14 at dead center, full 1.0 near corners/edges.
            zoneMask = Math.min(1.0, Math.max(0.12, (centerDist - 0.25) / 0.75));
          }

          const twinkle = 0.78 + 0.22 * Math.sin(t * 1.15 + (seed % 97) * 0.27);
          const baseAlpha = isCard ? 0.055 : 0.08;
          const clusterBoost = isCard ? 0.29 : 0.33;
          const alpha = (baseAlpha + maxInfluence * clusterBoost) * twinkle * zoneMask;

          if (alpha < 0.025) continue;

          // Slowly shift a small fraction of glyphs over time to sustain the flowing matrix feel.
          const cycle = prefersReduced ? 0 : Math.floor((t * 0.45 + (seed % 23) * 0.41));
          const glyphIndex = ((seed >>> 8) + cycle) % GLYPHS.length;
          const glyph = GLYPHS[glyphIndex]!;

          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(3)})`;
          ctx.fillText(glyph, x, y);
        }
      }
    };

    const tick = (now: number) => {
      if (prefersReduced || document.hidden) {
        rafId = 0;
        return;
      }
      if (now - lastDrawTime >= 42) {
        lastDrawTime = now;
        drawFrame(now);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      syncSize();
      drawFrame(performance.now());
      if (!prefersReduced && !document.hidden) {
        lastDrawTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        startLoop();
      }
    };

    const onReducedMotionChange = (ev: MediaQueryListEvent) => {
      prefersReduced = ev.matches;
      startLoop();
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
      resizeObserver = new ResizeObserver(() => {
        if (syncSize()) {
          drawFrame(performance.now());
        }
      });
      resizeObserver.observe(canvas.parentElement);
    }

    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange);
    startLoop();

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange);
    };
  }, [variant]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none ${
        className || 'absolute inset-0 h-full w-full'
      }`}
    />
  );
};
