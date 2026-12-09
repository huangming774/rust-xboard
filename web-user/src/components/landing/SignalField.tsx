import { useEffect, useRef } from 'react';

/**
 * Animated character field drawn on a canvas: clusters of `+ = 2 t *` glyphs
 * that flicker, drift with the portrait light and brighten around the pointer.
 * Pauses offscreen / in hidden tabs and renders a single still frame when the
 * visitor prefers reduced motion.
 */

const RAMP = ['.', ':', '*', '+', '=', 't', '2'];
const FRAME_MS = 1000 / 30;

export interface Blob {
  x: number;
  y: number;
  rx: number;
  ry: number;
  weight: number;
  /** phase offset for slow drift */
  phase: number;
}

// Normalized to the canvas box. Desktop follows the face / chest light of the portrait.
const DESKTOP_BLOBS: Blob[] = [
  { x: 0.52, y: 0.33, rx: 0.115, ry: 0.15, weight: 1, phase: 0 },
  { x: 0.585, y: 0.27, rx: 0.06, ry: 0.07, weight: 0.55, phase: 1.7 },
  { x: 0.43, y: 0.82, rx: 0.085, ry: 0.17, weight: 0.85, phase: 3.1 },
];
const MOBILE_BLOBS: Blob[] = [
  { x: 0.5, y: 0.3, rx: 0.3, ry: 0.13, weight: 1, phase: 0 },
  { x: 0.36, y: 0.55, rx: 0.2, ry: 0.1, weight: 0.7, phase: 2.4 },
];

export interface SignalLayout {
  desktop: Blob[];
  mobile: Blob[];
}

const HERO_LAYOUT: SignalLayout = { desktop: DESKTOP_BLOBS, mobile: MOBILE_BLOBS };

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function SignalField({ className, layout = HERO_LAYOUT }: { className?: string; layout?: SignalLayout }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let font = 14;
    let cellW = 9;
    let cellH = 15;
    let cols = 0;
    let rows = 0;
    let blobs = layout.desktop;
    let raf = 0;
    let last = 0;
    let visible = true;
    const start = performance.now();
    const pointer = { x: -9999, y: -9999, energy: 0 };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      font = Math.max(10, Math.min(17, width / 88));
      cellW = font * 0.66;
      cellH = font * 1.12;
      cols = Math.ceil(width / cellW);
      rows = Math.ceil(height / cellH);
      blobs = width < 720 ? layout.mobile : layout.desktop;
      ctx.font = `500 ${font}px "JetBrains Mono", "Cascadia Mono", "SF Mono", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (reduceMotion) draw(0);
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, width, height);
      const time = t / 1000;
      // A soft scan band that sweeps down the field every ~7 seconds.
      const scanY = ((time / 7) % 1) * (height * 1.4) - height * 0.2;
      const pRadius = Math.max(110, width * 0.09);
      ctx.globalCompositeOperation = 'lighter';

      for (let r = 0; r < rows; r++) {
        const y = r * cellH + cellH / 2;
        const ny = y / height;
        const scan = Math.exp(-(((y - scanY) / (height * 0.06)) ** 2)) * 0.35;
        for (let c = 0; c < cols; c++) {
          const x = c * cellW + cellW / 2;
          const nx = x / width;

          let density = 0;
          let hueBias = 0;
          for (const b of blobs) {
            const bx = b.x + Math.sin(time * 0.23 + b.phase) * 0.012;
            const by = b.y + Math.cos(time * 0.19 + b.phase) * 0.014;
            const dx = (nx - bx) / b.rx;
            const dy = (ny - by) / b.ry;
            const g = Math.exp(-(dx * dx + dy * dy)) * b.weight;
            if (g > density) hueBias = dx;
            density += g;
          }

          let pBoost = 0;
          if (pointer.energy > 0.01) {
            const pdx = x - pointer.x;
            const pdy = y - pointer.y;
            const d2 = (pdx * pdx + pdy * pdy) / (pRadius * pRadius);
            if (d2 < 1) pBoost = (1 - d2) * (1 - d2) * pointer.energy;
          }

          const seed = r * 977 + c * 131;
          const grain = hash(seed + Math.floor(time * (2 + hash(seed) * 5)));
          const value = density * (0.72 + grain * 0.45) + scan * density + pBoost * 0.9;
          if (value < 0.3) continue;

          const flick = pBoost > 0.05 ? Math.floor(time * 18 + seed) : Math.floor(time * (1.5 + hash(seed + 7) * 3));
          const idx = Math.min(RAMP.length - 1, Math.floor(value * 4.2 + hash(seed + flick) * 1.6));
          const ch = RAMP[idx];

          // warm amber/lime on the lit side, cooling to cyan and blue at the edges
          const hue = 35 + Math.max(-1, Math.min(1.6, hueBias)) * 70 + 75 + pBoost * 40;
          const light = Math.min(88, 52 + value * 26);
          const alpha = Math.min(0.95, (value - 0.3) * 1.25 + pBoost * 0.3);
          ctx.fillStyle = `hsla(${hue.toFixed(0)} 85% ${light.toFixed(0)}% / ${alpha.toFixed(2)})`;
          ctx.fillText(ch, x, y);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < FRAME_MS) return;
      last = now;
      pointer.energy *= 0.94;
      draw(now - start);
    };

    const startLoop = () => {
      if (reduceMotion || raf || !visible || document.hidden) return;
      raf = requestAnimationFrame(loop);
    };
    const stopLoop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };

    const onPointer = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.energy = Math.min(1, pointer.energy + 0.35);
    };
    const onVisibility = () => (document.hidden ? stopLoop() : startLoop());

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) startLoop();
      else stopLoop();
    });
    io.observe(canvas);
    resize();
    startLoop();
    if (!reduceMotion) window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopLoop();
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [layout]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
