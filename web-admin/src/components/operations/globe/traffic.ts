import { geoDistance, geoInterpolate } from 'd3-geo';
import { camera, type Point, type Site } from '@/lib/globe';
import { circle, colors, glow } from './earth';

type Project = ReturnType<typeof camera>;
type Screen = ReturnType<Project>;
type Context = CanvasRenderingContext2D;
export type Hit = { x: number; y: number; w: number; h: number; site: Site };
const inbound = '#49f8dc', outbound = '#b79aff';

export function routesFor(sites: Site[], origin?: Site) {
  if (!origin) return [];
  return sites.filter(s => s !== origin && (s.rx || s.tx))
    .sort((a, b) => b.rx + b.tx - a.rx - a.tx).slice(0, 64)
    .map((site, index) => {
      const path = geoInterpolate(origin.point, site.point);
      const peak = Math.min(0.34, geoDistance(origin.point, site.point) * 0.30);
      const samples = Array.from({ length: 81 }, (_, i) => ({
        point: path(i / 80) as Point, height: 1 + peak * Math.sin(i * Math.PI / 80),
      }));
      return { site, samples, offset: index * 0.381966 };
    });
}

function packet(ctx: Context, points: Screen[], phase: number, rate: number, color: string, reverse: boolean) {
  if (!rate) return;
  const speed = Math.min(1, Math.log10(1 + rate / 1024) / 5.5);
  const end = Math.floor((phase * (0.18 + speed * 0.23) % 1) * points.length);
  ctx.strokeStyle = color;
  for (let i = Math.max(1, end - 15); i <= end; i++) {
    const a = points[reverse ? points.length - i : i - 1], b = points[reverse ? points.length - 1 - i : i];
    if (!a.visible || !b.visible) continue;
    ctx.globalAlpha = 1 - (end - i) / 16;
    ctx.lineWidth = ctx.globalAlpha * (1.2 + speed * 1.6);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    if (i === end) {
      glow(ctx, b.x, b.y, 7, color);
      circle(ctx, b.x, b.y, 1.65);
      ctx.fillStyle = 'white';
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

export function traffic(ctx: Context, routes: ReturnType<typeof routesFor>, project: Project, time: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const { site, samples, offset } of routes) {
    const points = samples.map(s => project(s.point, s.height));
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!p.visible) continue;
      if (points[i - 1]?.visible) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    }
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#2c86fe18';
    ctx.stroke();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = site.health === 'error' ? '#ff546199' : '#5eacff9a';
    ctx.stroke();
    // Relative to the remote site. The hub is a visual reference, not a measured peer.
    packet(ctx, points, time + offset * 4, site.rx, inbound, false);
    packet(ctx, points, time + offset * 4 + 1.5, site.tx, outbound, true);
  }
  ctx.restore();
}

function beacon(ctx: Context, p: Screen, site: Site, time: number, focus: boolean) {
  const alert = site.health === 'error';
  const color = colors[site.health];
  const phase = (time / (alert ? 1.5 : 2.8) + site.nodes[0].id * 0.11) % 1;
  ctx.save();
  ctx.strokeStyle = color;
  if (focus || alert) {
    ctx.globalAlpha = 0.8 * (1 - phase);
    circle(ctx, p.x, p.y, 10 + phase * 18);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const pulse = alert ? 0.5 + Math.cos(phase * 2 * Math.PI) * 0.5 : 0;
  glow(ctx, p.x, p.y, alert ? 18 + pulse * 16 : focus ? 24 : 14, color);
  circle(ctx, p.x, p.y, focus ? 10 : 6);
  ctx.lineWidth = (focus ? 2 : 1) + pulse * 2;
  ctx.stroke();
  circle(ctx, p.x, p.y, focus ? 5 : 3.4);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
}

export function beacons(ctx: Context, sites: Site[], project: Project, time: number,
  selected: Site | undefined, hovered: Site | undefined, width: number, height: number) {
  const priority = (s: Site) => s === hovered ? 3 : s === selected ? 2 : s.health === 'error' ? 1 : 0;
  const markers = sites.map(site => ({ site, p: project(site.point) }))
    .filter(({ p }) => p.visible && p.x > 0 && p.y > 0 && p.y < height && p.x < width)
    .sort((a, b) => priority(b.site) - priority(a.site) || b.p.z - a.p.z);
  const hits: Hit[] = markers.map(({ p, site }) => ({ site, x: p.x - 10, y: p.y - 10, w: 20, h: 20 }));
  for (let i = markers.length - 1; i >= 0; i--) {
    const { site, p } = markers[i];
    beacon(ctx, p, site, time, site === selected || site === hovered);
  }
  ctx.save();
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const limit = width < 460 ? 5 : width < 820 ? 9 : 14;
  let labels = 0;
  for (const { site, p } of markers.slice(0, 100)) {
    if (labels >= limit) break;
    const focused = site === hovered || site === selected;
    const color = colors[site.health];
    const name = Array.from(site.label);
    const label = (site.health === 'error' ? '!  ' : '') + (name.length > 8 ? name.slice(0, 7).join('') + '…' : site.label)
      + (site.nodes.length > 1 ? ' ×' + site.nodes.length : '');
    const w = ctx.measureText(label).width + 18, h = 24;
    const side = p.x > width / 2 ? 1 : -1;
    for (const [dx, dy] of [[side,-1],[side,1],[-side,-1],[-side,1],[side,-2],[side,2],[-side,2],[-side,-2]]) {
      const x = p.x + (dx > 0 ? 22 : -22 - w), y = p.y + dy * 25 - h / 2;
      if (x < 5 || y < (x < 220 ? 26 : 6) || x + w > width - 5 || y + h > height - (width < 560 ? 27 : 49)) continue;
      if (hits.some(b => x < b.x + b.w + 3 && x + w + 3 > b.x && y < b.y + b.h + 4 && y + h + 4 > b.y)) continue;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + dx * 15, y + h / 2);
      ctx.lineTo(dx > 0 ? x : x + w, y + h / 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = color + 'b3';
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 6);
      ctx.fillStyle = site.health === 'error' ? '#380f23ed' : focused ? '#063342f5' : '#071a32e8';
      ctx.fill();
      ctx.strokeStyle = color + (focused || site.health === 'error' ? 'ed' : '66');
      ctx.stroke();
      ctx.fillStyle = site.health === 'error' ? '#ffb2bc' : focused ? '#a6fff1' : '#edfcff';
      ctx.fillText(label, x + 9, y + h / 2);
      hits.push({ site, x, y, w, h });
      labels++;
      break;
    }
  }
  ctx.restore();
  return hits;
}
