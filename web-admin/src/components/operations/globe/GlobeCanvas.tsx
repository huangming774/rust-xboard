import { Crosshair, Minus, Pause, Play, Plus, Rotate3d } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { camera, wrap, type Point, type Site } from '@/lib/globe';
import { drawEarth, drawSky } from './earth';
import { beacons, routesFor, traffic, type Hit } from './traffic';

interface Props {
  sites: Site[];
  focus?: Site;
  pick: (id: number) => void;
  selectedId?: number;
  showTraffic: boolean;
}

const limit = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
// An oblique look at the hub gives great-circle paths depth. From directly
// overhead every arc through the hub would project onto a straight radius.
function home(focus?: Site, zoom = 1): Point {
  if (!focus) return [112, 20];
  const [lon, lat] = focus.point;
  return [wrap(lon - 18 / zoom), limit(lat + (lat > 42 ? -23 : 23) / zoom, -90, 90)];
}

function mount(el: HTMLCanvasElement, props: Props, stopSpin: () => void) {
  const ctx = el.getContext('2d')!;
  const base = document.createElement('canvas');
  const surface = base.getContext('2d')!;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let center = home(props.focus), target: Point | undefined;
  let zoom = 1, dirty = true, visible = false, spin = false, paused = false;
  let width = 0, height = 0, frame = 0, last = 0, clock = 0;
  let drag: { x: number; y: number; start: Point; moved: boolean; id: number } | undefined;
  let routes = props.showTraffic ? routesFor(props.sites, props.focus) : [];
  let hits: Hit[] = [], hovered: Site | undefined;
  const radius = () => Math.min(width * 0.405, height * 0.414) * zoom;
  const render = () => {
    const x = width / 2, y = height / 2, r = radius();
    if (!r) return;
    if (dirty) {
      surface.clearRect(0, 0, width, height);
      drawSky(surface, width, height);
      drawEarth(surface, center, x, y, r);
      dirty = false;
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(base, 0, 0, width, height);
    const project = camera(center, r, x, y);
    traffic(ctx, routes, project, clock);
    hits = beacons(ctx, props.sites, project, clock, props.focus, hovered, width, height);
  };
  const schedule = () => {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(tick);
  };
  function tick(now: number) {
    frame = 0;
    if (!visible || document.hidden) return;
    const animate = !motion.matches && !paused;
    if (now - last < 32 && !dirty) { schedule(); return; }
    const dt = Math.min(0.07, (now - last) / 1000);
    last = now;
    if (animate) clock += dt;
    if (target) {
      const dx = wrap(target[0] - center[0]), dy = target[1] - center[1];
      const k = 1 - Math.exp(-7 * dt);
      if (!animate || Math.hypot(dx, dy) < 0.12) {
        center = target;
        target = undefined;
      } else center = [wrap(center[0] + dx * k), center[1] + dy * k];
      dirty = true;
    } else if (animate && spin && !hovered && !drag) {
      center = [wrap(center[0] + dt * 5), center[1]];
      dirty = true;
    }
    render();
    if (target || (animate && (spin || routes.length || props.sites.length))) schedule();
  }
  function resize() {
    const dpr = limit(devicePixelRatio || 1, 1, 2);
    width = el.clientWidth;
    height = el.clientHeight;
    el.width = base.width = Math.round(width * dpr);
    el.height = base.height = Math.round(height * dpr);
    for (const layer of [surface, ctx]) layer.setTransform(dpr, 0, 0, dpr, 0, 0);
    dirty = true;
    schedule();
  }
  function siteAt(e: PointerEvent) {
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) * width / rect.width, y = (e.clientY - rect.top) * height / rect.height;
    return hits.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.site;
  }
  function start(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return;
    el.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, start: center, moved: false, id: e.pointerId };
    el.style.cursor = 'grabbing';
    target = undefined;
    spin = false;
    stopSpin();
  }
  function move(e: PointerEvent) {
    if (!drag) {
      const site = siteAt(e);
      if (site !== hovered) {
        hovered = site;
        el.style.cursor = site ? 'pointer' : 'grab';
        schedule();
      }
    } else if (e.pointerId === drag.id) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      hovered = undefined;
      const factor = 64 / radius();
      center = [wrap(drag.start[0] - dx * factor), limit(drag.start[1] + dy * factor, -90, 90)];
      dirty = true;
      schedule();
    }
  }
  function leave() {
    hovered = undefined;
    el.style.cursor = 'grab';
    schedule();
  }
  function end(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return;
    const site = !drag.moved && e.type === 'pointerup' && siteAt(e);
    drag = undefined;
    if (site) {
      const index = site.nodes.findIndex(n => n.id === props.selectedId);
      props.pick(site.nodes[(index + 1) % site.nodes.length].id);
      target = home(site, zoom);
    }
    leave();
  }
  function scale(by: number) {
    zoom = limit(zoom * by, 0.7, 3);
    if (target) target = home(props.focus, zoom);
    dirty = true;
    schedule();
  }
  function reset() {
    zoom = 1;
    spin = false;
    stopSpin();
    target = props.focus?.point ?? home();
    schedule();
  }
  function keyboard(e: KeyboardEvent) {
    if (e.key === 'Home') reset();
    else if (e.key === '+' || e.key === '=') scale(1.2);
    else if (e.key === '-') scale(1 / 1.2);
    else if (e.key.startsWith('Arrow')) {
      stopSpin();
      const dx = e.key === 'ArrowLeft' ? -15 : e.key === 'ArrowRight' ? 15 : 0;
      const dy = e.key === 'ArrowUp' ? 10 : e.key === 'ArrowDown' ? -10 : 0;
      target = [wrap(center[0] + dx), limit(center[1] + dy, -90, 90)];
      schedule();
    } else return;
    e.preventDefault();
  }

  const size = new ResizeObserver(resize);
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; schedule(); });
  size.observe(el);
  observer.observe(el);
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener('change', schedule);
  el.addEventListener('pointerdown', start);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', end);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('keydown', keyboard);
  return {
    reset, scale,
    update(next: Props, rotate: boolean, pause: boolean) {
      if (props.selectedId !== next.selectedId || props.focus?.point[0] !== next.focus?.point[0]
        || props.focus?.point[1] !== next.focus?.point[1]) {
        target = home(next.focus, zoom);
        hovered = undefined;
        if (rotate) stopSpin();
      }
      if (next.sites !== props.sites || next.focus !== props.focus || props.showTraffic !== next.showTraffic) {
        routes = next.showTraffic ? routesFor(next.sites, next.focus) : [];
        hovered = undefined;
      }
      props = next;
      spin = rotate;
      paused = pause;
      schedule();
    },
    dispose() {
      size.disconnect();
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', schedule);
      motion.removeEventListener('change', schedule);
      el.removeEventListener('pointerdown', start);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.removeEventListener('lostpointercapture', end);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('keydown', keyboard);
    },
  };
}

export function GlobeCanvas(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<ReturnType<typeof mount> | null>(null);
  const [spin, setSpin] = useState(false);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const scene = mount(canvas.current!, props, () => setSpin(false));
    view.current = scene;
    return () => { scene.dispose(); view.current = null; };
  }, []);
  useEffect(() => { view.current?.update(props, spin, paused); });
  return <div className="geo-stage">
    <canvas ref={canvas} tabIndex={0} aria-label="全球节点地图。拖动或使用方向键旋转，加减键缩放，Home 键复位。可在节点列表中选择地点。" />
    <div className="geo-controls">
      <button type="button" title="放大" aria-label="放大" onClick={() => view.current?.scale(1.2)}><Plus /></button>
      <button type="button" title="缩小" aria-label="缩小" onClick={() => view.current?.scale(1/1.2)}><Minus /></button>
      <button type="button" title="定位所选节点" aria-label="定位所选节点" onClick={() => view.current?.reset()}><Crosshair /></button>
      <button type="button" className="geo-motion" title="自动旋转" aria-label="自动旋转" aria-pressed={spin} disabled={paused} onClick={() => setSpin(!spin)}><Rotate3d /></button>
      <button type="button" className="geo-motion" title={paused ? '继续动效' : '暂停动效'} aria-label={paused ? '继续动效' : '暂停动效'}
        onClick={() => setPaused(!paused)}>{paused ? <Play /> : <Pause />}</button>
    </div>
  </div>;
}
