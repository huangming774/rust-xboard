import { geoEquirectangular, geoGraticule, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import atlas from 'world-atlas/land-110m.json';
import { camera, radians, type Point } from '@/lib/globe';

const earth = feature(atlas as unknown as Parameters<typeof feature>[0], 'land');
const grid = geoGraticule().step([15, 15])();
const tau = Math.PI * 2;
type Context = CanvasRenderingContext2D;
export const colors = { ok: '#49f8ca', warning: '#ffca63', error: '#ff536c' };

// Sample the coast mask once. Longitude spacing grows towards the poles to keep
// the density of the illuminated land points steady as the sphere rotates.
function landPoints() {
  const mask = document.createElement('canvas');
  mask.width = 1440;
  mask.height = 720;
  const ctx = mask.getContext('2d')!;
  ctx.beginPath();
  geoPath(geoEquirectangular().scale(mask.width / tau).translate([720, 360]), ctx)(earth);
  ctx.fill();
  const pixels = ctx.getImageData(0, 0, 1440, 720).data;
  const points: Point[] = [];
  for (let lat = -89; lat <= 89; lat += 0.92) {
    const spacing = 0.92 / Math.cos(lat * radians);
    for (let lon = -180; lon < 180; lon += spacing) {
      const p = (Math.floor((90 - lat) * 4) * 1440 + Math.floor((lon + 180) * 4)) * 4;
      if (pixels[p + 3] > 128) points.push([lon, lat]);
    }
  }
  return points;
}
let dots: Point[] | undefined;

export function circle(ctx: Context, x: number, y: number, radius: number) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
}

export function glow(ctx: Context, x: number, y: number, radius: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color + 'bd');
  g.addColorStop(0.35, color + '44');
  g.addColorStop(1, color + '00');
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export function drawSky(ctx: Context, width: number, height: number) {
  let seed = 432;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  ctx.save();
  for (let i = 0; i < width * height / 760; i++) {
    const x = random() * width, y = random() * height;
    const size = 0.4 + random() ** 6 * 1.15;
    ctx.globalAlpha = 0.22 + random() * 0.66;
    if (i % 47 === 0) glow(ctx, x, y, 5, '#54a2ff');
    ctx.fillStyle = '#c4e3ff';
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}

export function drawEarth(ctx: Context, center: Point, x: number, y: number, r: number) {
  const project = camera(center, r, x, y);
  const projection = geoOrthographic().translate([x, y]).scale(r).rotate([-center[0], -center[1]]);
  const path = geoPath(projection, ctx);
  ctx.save();
  // The limb has two scales of scattered light and a very thin bright rim.
  const air = ctx.createRadialGradient(x, y, 0, x, y, r * 1.36);
  for (const [stop, color] of [
    [0, '#061431'], [0.73, '#0b2454'], [0.736, '#62d6ffcc'], [0.748, '#168affe0'],
    [0.78, '#1658e469'], [0.87, '#2735a425'], [1, '#1644be00'],
  ] as const) air.addColorStop(stop, color);
  ctx.fillStyle = air;
  ctx.fillRect(x - r * 1.36, y - r * 1.36, r * 2.72, r * 2.72);
  const ocean = ctx.createRadialGradient(x + r * 0.27, y + r * 0.42, 0, x, y, r);
  ocean.addColorStop(0, '#03091f');
  ocean.addColorStop(0.54, '#051839');
  ocean.addColorStop(0.93, '#0a3460');
  ocean.addColorStop(1, '#135789');
  circle(ctx, x, y, r);
  ctx.fillStyle = ocean;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  path(grid);
  ctx.strokeStyle = '#68bdff32';
  ctx.lineWidth = 0.65;
  ctx.stroke();
  const daylight = ctx.createLinearGradient(x - r * 0.4, y - r, x + r * 0.3, y + r);
  daylight.addColorStop(0, '#64deff9f');
  daylight.addColorStop(0.28, '#228bcb88');
  daylight.addColorStop(0.72, '#1959b679');
  daylight.addColorStop(1, '#584ab097');
  ctx.beginPath();
  path(earth);
  ctx.fillStyle = daylight;
  ctx.fill();
  ctx.lineWidth = Math.min(1.25, 0.5 + r / 740);
  ctx.strokeStyle = '#74ceffab';
  ctx.stroke();
  dots ??= landPoints();
  const size = Math.max(0.78, r * 0.0043);
  const lights = ctx.createLinearGradient(x, y - r, x + r * 0.5, y + r);
  lights.addColorStop(0, '#cefaff');
  lights.addColorStop(0.4, '#6ad9ff');
  lights.addColorStop(0.75, '#548dfa');
  lights.addColorStop(1, '#a28aff');
  ctx.fillStyle = lights;
  ctx.beginPath();
  for (const point of dots) {
    const p = project(point);
    if (p.z <= 0.035) continue;
    const radius = size * (0.46 + 0.54 * p.z);
    ctx.moveTo(p.x + radius, p.y);
    ctx.arc(p.x, p.y, radius, 0, tau);
  }
  ctx.fill();
  const shade = ctx.createRadialGradient(x, y, r * 0.73, x, y, r);
  shade.addColorStop(0, '#00052200');
  shade.addColorStop(0.72, '#05124563');
  shade.addColorStop(0.96, '#378ff060');
  shade.addColorStop(1, '#8ffaffeb');
  ctx.fillStyle = shade;
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  ctx.restore();

  // A graduated orbital scale, with a brighter sunward edge.
  circle(ctx, x, y, r);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = '#b8faff';
  ctx.stroke();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 180; i++) {
    ctx.rotate(tau / 180);
    ctx.moveTo(0, r + 12);
    ctx.lineTo(0, r + (i % 5 ? 14 : 18));
  }
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = '#81bfff6e';
  ctx.stroke();
  circle(ctx, 0, 0, r + 23);
  ctx.strokeStyle = '#6c9fee40';
  ctx.stroke();
  ctx.restore();
}
