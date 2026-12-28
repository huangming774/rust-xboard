import type { Service, Tone } from '@/lib/operations';

type Context = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;
type Point = [number, number];
const tau = 2 * Math.PI;

// Shared with the SVG floor, so the optical paths always terminate under the pads.
export const positions: Record<Service, Point> = {
  nodes: [320, 155], postgres: [112, 260], redis: [528, 260],
};
const light = { nodes: '#49f5f2', postgres: '#59baff', redis: '#ff7299' };

function gradient(ctx: Context, x: number, y: number, w: number, h: number, ...colors: string[]) {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

function glow(ctx: Context, x: number, y: number, rx: number, ry: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = g;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function fill(ctx: Context, paint: Paint, rim?: Paint, width = 1) {
  ctx.fillStyle = paint;
  ctx.fill();
  if (rim) {
    ctx.lineWidth = width;
    ctx.strokeStyle = rim;
    ctx.stroke();
  }
}

function rect(ctx: Context, x: number, y: number, w: number, h: number, r: number, paint: Paint, rim?: Paint, width = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  fill(ctx, paint, rim, width);
}

function oval(ctx: Context, y: number, rx: number, ry: number, paint: Paint, rim?: Paint, width = 1) {
  ctx.beginPath();
  ctx.ellipse(0, y, rx, ry, 0, 0, tau);
  fill(ctx, paint, rim, width);
}

function ring(ctx: Context, y: number, r: number, tilt: number, paint: Paint, width: number, a = 0, b = tau) {
  ctx.beginPath();
  ctx.ellipse(0, y, r, r * tilt, 0, a, b);
  ctx.strokeStyle = paint;
  ctx.lineWidth = width;
  ctx.stroke();
}

function dock(ctx: Context, r: number, color: string, active: boolean) {
  const t = 0.405;
  glow(ctx, 0, 6, r * 1.65, r * 0.79, color + (active ? '51' : '32'));
  glow(ctx, 0, 6, r * 1.32, r * 0.58, '#00041bf2');
  ring(ctx, 2, r + 13, t, color + '56', 0.7);
  ctx.setLineDash([1, 4]);
  ring(ctx, 2, r + 9, t, color + 'b0', 1.7);
  ctx.setLineDash([]);
  for (const a of [0.24, 1.99, 3.38, 5.14]) {
    ring(ctx, 2, r + 13, t, color + (active ? 'ff' : '96'), active ? 2 : 1.1, a, a + 0.61);
  }
  const rim = gradient(ctx, -r, 0, 2 * r, 0, '#325586', '#091430', '#23385f', '#040b21', '#19365f');
  oval(ctx, 6, r, t * r, rim, color + '77');
  ring(ctx, 3, r, t, color, 1.7, 0, Math.PI);
  oval(ctx, 0, r, t * r, '#071328', '#9edbfcbd');
  oval(ctx, -1, r - 5, t * (r - 5), '#112d4e', color + 'bb');
  oval(ctx, -1, r - 9, t * (r - 9), '#040f24', color + '5c');
  glow(ctx, 0, -4, r, t * r, color + 'bd');
  ring(ctx, 0, r * 0.77, t, color + '99', 0.9);
  const beam = gradient(ctx, 0, -58, 0, 65, color + '00', color + '0a', color + (active ? '45' : '27'));
  ctx.fillStyle = beam;
  ctx.fillRect(-r * 0.72, -58, r * 1.44, 58);
  glow(ctx, 0, 0, r * .84, 11, color + 'd8');
}

// Local orthographic basis. Rounded horizontal edges become elliptical arcs;
// extrude the visible half of the perimeter to join the front and right faces.
function camera(ctx: Context, yaw: number, pitch: number) {
  const c = Math.cos(yaw), s = Math.sin(yaw), t = Math.sin(pitch), lift = Math.cos(pitch);
  function lid(z: number, draw: () => void) {
    ctx.save();
    ctx.transform(c, s * t, -s, c * t, 0, -z * lift);
    draw();
    ctx.restore();
  }
  function slab(w: number, d: number, z: number, h: number, r: number,
    front: string, side: string, top: string, edge: string) {
    const x = (w / 2 - r), y = (d / 2 - r);
    const angle = Math.PI / 2 + yaw;
    const corners: [number, number, number, number][] = [
      [-x, y, Math.PI, angle], [x, y, angle, yaw], [x, -y, yaw, 0],
    ];
    const perimeter = (level: number, reverse = false) => {
      for (let i = 0; i < 3; i++) {
        const [a, b, start, end] = corners[reverse ? 2 - i : i];
        ctx.ellipse(a * c - b * s, (a * s + b * c) * t - level * lift,
          r, r * t, 0, reverse ? end : start, reverse ? start : end, !reverse);
      }
    };
    const span = x * c + y * s + r;
    const corner = 0.5 + (x * c - y * s) / (2 * span);
    const metal = ctx.createLinearGradient(-span, 0, span, 0);
    metal.addColorStop(0, edge);
    metal.addColorStop(0.045, front);
    metal.addColorStop(corner - 0.05, front);
    metal.addColorStop(corner - 0.018, edge);
    metal.addColorStop(corner + 0.036, side);
    metal.addColorStop(0.96, side);
    metal.addColorStop(1, front);
    ctx.beginPath();
    perimeter(z);
    perimeter(z + h, true);
    ctx.closePath();
    fill(ctx, metal);
    ctx.beginPath();
    perimeter(z);
    ctx.strokeStyle = edge;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    lid(z + h, () => {
      rect(ctx, -w / 2, -d / 2, w, d, r, gradient(ctx, -w/2, -d/2, w, d, edge, top, side), edge, 1.6);
    });
  }
  function rack(z: number, color: string) {
    const w = 139, d = 88, h = 22;
    slab(w - 7, d - 7, z - 3, 3, 7, '#11365c', '#091b38', '#164567', color + 'bb');
    slab(w, d, z, h, 7, '#264773', '#091934', '#194468', '#8bc9f5');
    ctx.save();
    ctx.transform(c, s * t, 0, lift, -w / 2 * c - d / 2 * s, (-w / 2 * s + d / 2 * c) * t - (z + h) * lift);
    rect(ctx, 6, 2, w - 12, 18, 3, gradient(ctx, 0, 0, 0, h, '#010924', '#0a1831', '#031128'), '#5987a7', .7);
    for (let i = 0; i < 3; i++) {
      rect(ctx, 11 + i * 6, 7, 3, 8, 1, i === 0 ? color : '#447199');
    }
    for (let i = 0; i < 5; i++) {
      const a = 34 + 15 * i;
      rect(ctx, a, 5, 13, 12, 1, '#142b48', '#385474', .6);
      ctx.fillStyle = '#040c1e';
      for (let j = 0; j < 4; j++) ctx.fillRect(a + 2 + j * 2.6, 7, 1.4, 6);
      ctx.fillStyle = color + '99';
      ctx.fillRect(a + 3, 14, 6, 1);
    }
    glow(ctx, 120, 11, 16, 10, color + '88');
    rect(ctx, 115, 9, 11, 3, 1.5, color, '#e5ffff', .75);
    ctx.restore();
    ctx.save();
    ctx.transform(s, -c * t, 0, lift, w / 2 * c - d / 2 * s, (w / 2 * s + d / 2 * c) * t - (z + h) * lift);
    ctx.fillStyle = '#355478';
    for (let i = 0; i < 16; i++) ctx.fillRect(10 + i * 4.5, 5, 2, 12);
    ctx.fillStyle = color + '94';
    ctx.fillRect(8, 1, d - 16, 1);
    ctx.restore();
  }

  function server(z: number, color: string) {
    for (let i = 0; i < 3; i++) rack(z + 26 * i, color);
    const level = z + 74;
    lid(level, () => {
      rect(ctx, -65, -40, 130, 80, 5, gradient(ctx, -60, -36, 120, 72, '#3f719a', '#0b2440', '#1b506d'), color);
      glow(ctx, 0, 0, 66, 61, color + '9e');
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        const length = i % 2 ? 61 : 36;
        for (const y of [-16, -8, 0, 8, 16]) {
          const end = length - Math.abs(y / 4);
          ctx.beginPath();
          ctx.moveTo(22, y);
          ctx.lineTo(27, y);
          ctx.lineTo(32, y * 1.5);
          ctx.lineTo(end, y * 1.5);
          ctx.lineWidth = 1;
          ctx.strokeStyle = color + 'bd';
          ctx.stroke();
          rect(ctx, end - 1.6, y * 1.5 - 1.6, 3.2, 3.2, 1.6, '#e2ffff');
        }
      }
    });
    slab(44, 44, level + 1, 5, 4, '#168d9c', '#054d6d', '#0f425a', color);
    lid(level + 6, () => {
      rect(ctx, -17, -17, 34, 34, 3, '#063454', '#8fffff', 2);
      glow(ctx, 0, 0, 27, 27, color + 'f8');
      rect(ctx, -9, -9, 18, 18, 2, '#d9ffff', color, 2);
    });
  }

  function cache(z: number, color: string, idle: boolean) {
    const face = idle ? '#743f77' : '#bd314f';
    const side = idle ? '#381f50' : '#691433';
    const top = idle ? '#a55791' : '#f54466';
    for (let i = 0; i < 3; i++) {
      const base = z + i * 24;
      slab(86, 82, base - 2, 3, 8, side, '#150b25', face, color + 'b0');
      slab(101, 96, base, 14, 9, face, side, top, color);
      lid(base + 14, () => {
        rect(ctx, -47, -44, 94, 88, 7, gradient(ctx, -47, -44, 86, 82, top, face, side), color + '9e', 1.6);
        if (i !== 2) return;
        const ink = '#fff4fe';
        rect(ctx, -28, -23, 27, 7, 1, ink);
        rect(ctx, -18, -33, 7, 27, 1, ink);
        ctx.beginPath();
        ctx.arc(17, -19, 12, 0, tau);
        fill(ctx, ink);
        ctx.beginPath();
        ctx.moveTo(4, 6);
        ctx.lineTo(32, 5);
        ctx.lineTo(19, 29);
        fill(ctx, ink);
        rect(ctx, -32, 10, 28, 15, 2, side, color, .8);
      });
    }
  }

  function database(z: number, color: string) {
    const r = 51;
    const body = gradient(ctx, -r, 0, 2 * r, 0,
      '#2767bc', '#589dfa', '#1961d4', '#0a409d', '#081f61', '#062057', '#204eae');
    for (let i = 0; i < 3; i++) {
      const bottom = -(z + i * 25) * lift, top = bottom - 21 * lift;
      ctx.beginPath();
      ctx.ellipse(0, bottom, r, r * t, 0, 0, Math.PI);
      ctx.lineTo(-r, top);
      ctx.lineTo(r, top);
      ctx.closePath();
      fill(ctx, body, '#4394e6', 1);
      ring(ctx, bottom - 1, r, t, '#83d7ff', 1.4, 0, Math.PI);
      ring(ctx, bottom - 4, r, t, '#7bd7ff96', 0.8, 0, Math.PI);
      for (let j = 0; j < 3; j++) {
        const angle = 1.15 - j * .12;
        const x = r * Math.cos(angle), y = bottom - 11 + r * t * Math.sin(angle);
        glow(ctx, x, y, 7, 6, color + 'bd');
        rect(ctx, x - 1.6, y - 1.6, 3.2, 3.2, 1.6, '#e6feff');
      }
      oval(ctx, top, r, r * t, '#0b2358', '#b7ecff', 1.5);
      oval(ctx, top, 46, 46 * t, '#0d3a7b', color, 1);
    }
    const top = -(z + 71) * lift;
    oval(ctx, top, 42, 42 * t, gradient(ctx, -42, top - 21, 76, 30, '#599eff', '#145cc8', '#082967'), color);
    ring(ctx, top, 35, t, '#7abfff', .65);
    oval(ctx, top, 27, 27 * t, '#081e53', color);
    glow(ctx, 0, top, 39, 22, '#329affee');
    oval(ctx, top, 19, 19 * t, '#43acff', '#c1f5ff', 1.7);
    oval(ctx, top, 12, 12 * t, '#b1edff', '#edffff');
    glow(ctx, 0, top, 28, 10, '#ffffff88');
  }
  return { server, database, cache };
}

export function drawServices(
  canvas: HTMLCanvasElement, selected: Service, states: Record<Service, Tone>, x: number, y: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scale = Math.max(1, Math.min(3, (canvas.clientWidth * Math.max(1.5, window.devicePixelRatio)) / 640));
  const width = Math.round(640 * scale);
  if (canvas.width !== width) {
    canvas.width = width;
    canvas.height = Math.round(374 * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, 640, 374);
  const view = camera(ctx, .68 + .18 * x, .49 + .07 * y);
  for (const service of ['nodes', 'postgres', 'redis'] as const) {
    const [cx, cy] = positions[service];
    const active = selected === service, state = states[service];
    const accent = state === 'error' ? '#ff6178' : state === 'warning' ? '#ffbe60'
      : state === 'idle' && service === 'redis' ? '#d18ad4' : light[service];
    ctx.save();
    ctx.translate(cx, cy);
    const r = service === 'nodes' ? 98 : 80;
    glow(ctx, 0, -50, r * 1.56, r * 1.22, accent + (active ? '3d' : '21'));
    dock(ctx, r, accent, active);
    const z = active ? 28 : 21;
    if (service === 'nodes') view.server(z, accent);
    else if (service === 'postgres') view.database(z, accent);
    else view.cache(z, accent, state === 'idle');
    ctx.restore();
  }
}
