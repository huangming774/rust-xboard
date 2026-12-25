import type { Service, Tone } from '@/lib/operations';

// Orthographic camera. Draw the visible faces in local coordinates so every
// vent, LED and highlight stays on its own surface as the camera moves.
const positions: Record<Service, [number, number]> = {
  nodes: [320, 145], postgres: [120, 242], redis: [520, 242],
};
const colors = { nodes: '#58f0d5', postgres: '#68baff', redis: '#ff7797' };
type Context = CanvasRenderingContext2D;

function gradient(ctx: Context, endX: number, endY: number, stops: string[]) {
  const g = ctx.createLinearGradient(0, 0, endX, endY);
  stops.forEach((color, index) => g.addColorStop(index / (stops.length - 1), color));
  return g;
}

function disk(ctx: Context, radius: number, fill: string | CanvasGradient, stroke?: string) {
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function model(ctx: Context, service: Service, tone: Tone, active: boolean, yaw: number, pitch: number) {
  const [cx, cy] = positions[service];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const tilt = Math.sin(pitch), lift = Math.cos(pitch);
  const accent = tone === 'error' ? '#ff6c77' : tone === 'idle' ? '#8497b0'
    : tone === 'warning' ? '#ffc86c' : colors[service];
  const paint = tone === 'idle' ? '#7890ac' : colors[service];
  ctx.save();
  ctx.translate(cx, cy);
  const halo = ctx.createRadialGradient(0, -25, 0, 0, -25, 116);
  halo.addColorStop(0, accent + (active ? '5c' : '30'));
  halo.addColorStop(1, accent + '00');
  ctx.fillStyle = halo;
  ctx.fillRect(-120, -150, 240, 245);
  const plane = (face: 'top' | 'front' | 'side', w: number, d: number, z: number, draw: () => void) => {
    ctx.save();
    const x = (face === 'side' ? w : -w) / 2;
    const y = (face === 'top' ? -d : d) / 2;
    const left = x * c - y * s;
    const top = (x * s + y * c) * tilt - z * lift;
    if (face === 'top') ctx.transform(c, s * tilt, -s, c * tilt, left, top);
    if (face === 'front') ctx.transform(c, s * tilt, 0, lift, left, top);
    if (face === 'side') ctx.transform(s, -c * tilt, 0, lift, left, top);
    draw();
    ctx.restore();
  };

  function box(w: number, d: number, z: number, h: number, color: string, kind: 'deck' | 'rack' | 'cache') {
    for (const face of ['side', 'front'] as const) {
      plane(face, w, d, z + h, () => {
        const size = face === 'front' ? w : d;
        ctx.fillStyle = gradient(ctx, size, 0, face === 'front'
          ? ['#243c56', '#142639', '#203a52', '#0d1c32']
          : ['#0b1729', '#172a42', '#081426']);
        ctx.fillRect(0, 0, size, h);
        ctx.fillStyle = color + (kind === 'cache' ? (face === 'front' ? 'a0' : '62') : '16');
        ctx.fillRect(0, 0, size, h);
        ctx.fillStyle = color + '90';
        ctx.fillRect(0, 0, size, 1.15);
        ctx.fillStyle = color + '64';
        ctx.fillRect(0, h - 1.2, size, 1);
        ctx.fillRect(0, 0, 1.3, h);
        if (kind === 'deck') {
          ctx.fillStyle = color;
          ctx.fillRect(size * 0.25, h / 2, size * 0.5, 1.4);
        } else if (kind === 'rack') {
          if (face === 'front') {
            ctx.fillStyle = '#091624';
            ctx.fillRect(7, 4, size - 14, h - 8);
            ctx.fillStyle = color;
            for (let i = 0; i < 3; i++) ctx.fillRect(12 + i * 7, h / 2 - 1.8, 3.5, 3.6);
            ctx.fillStyle = '#779ab5';
            for (let i = 0; i < 17; i++) ctx.fillRect(46 + i * 4, 7, 1.8, h - 14);
            ctx.fillStyle = '#62dcff';
            ctx.fillRect(size - 19, h / 2 - 1, 8, 2);
          } else {
            ctx.fillStyle = '#071426';
            for (let i = 0; i < 14; i++) ctx.fillRect(10 + i * 4, 4, 2.3, h - 8);
          }
        }
      });
    }
    plane('top', w, d, z + h, () => {
      ctx.fillStyle = gradient(ctx, w, d, ['#253b59', '#0e2034', '#35526b']);
      ctx.fillRect(0, 0, w, d);
      ctx.fillStyle = color + (kind === 'cache' ? 'd6' : kind === 'rack' ? '42' : '20');
      ctx.fillRect(0, 0, w, d);
      ctx.strokeStyle = color + 'd9';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(0, 0, w, d);
      if (kind === 'rack') {
        ctx.strokeStyle = color + '80';
        ctx.strokeRect(5, 5, w - 10, d - 10);
        ctx.fillStyle = '#0c3848';
        ctx.fillRect(w / 2 - 19, d / 2 - 19, 38, 38);
        ctx.strokeStyle = color;
        ctx.strokeRect(w / 2 - 15, d / 2 - 15, 30, 30);
        ctx.fillStyle = color;
        for (const x of [-10, 0, 10]) {
          for (const dir of [-1, 1]) {
            ctx.fillRect(w / 2 + x, d / 2 + 23 * dir - 3, 2, 6);
            ctx.fillRect(w / 2 + 24 * dir - 4, d / 2 + x, 8, 2);
          }
        }
        ctx.fillRect(w / 2 - 8, d / 2 - 8, 16, 16);
      }
      if (kind === 'cache') {
        ctx.fillStyle = '#ffebf1';
        ctx.fillRect(19, 21, 23, 6);
        ctx.fillRect(27, 13, 7, 22);
        ctx.fillRect(53, 43, 18, 17);
        ctx.save();
        ctx.translate(62, 23);
        disk(ctx, 10, '#ffebf1');
        ctx.restore();
        ctx.fillStyle = '#692640';
        ctx.fillRect(20, 46, 21, 10);
      }
    });
  }

  const width = service === 'nodes' ? 154 : 118;
  box(width, 100, 0, 8, accent, 'deck');
  const z = active ? 23 : 16;
  if (service === 'nodes') {
    for (let i = 0; i < 3; i++) box(134, 80, z + i * 25, 20, accent, 'rack');
  } else if (service === 'redis') {
    for (let i = 0; i < 3; i++) box(92, 76, z + i * 23, 14, paint, 'cache');
  } else {
    for (let i = 0; i < 3; i++) {
      const radius = 46;
      const height = 19 * lift;
      ctx.save();
      ctx.translate(0, -(z + 24 * i + 19) * lift);
      ctx.beginPath();
      ctx.ellipse(0, height, radius, radius * tilt, 0, 0, Math.PI);
      ctx.lineTo(-radius, 0);
      ctx.lineTo(radius, 0);
      ctx.closePath();
      ctx.translate(-radius, 0);
      ctx.fillStyle = gradient(ctx, 2 * radius, 0,
        ['#193870', '#428bca', '#235eaa', '#12396f', '#081e49', '#245e90']);
      ctx.fill();
      ctx.translate(radius, 0);
      ctx.beginPath();
      ctx.ellipse(0, height - 1, radius, radius * tilt, 0, 0, Math.PI);
      ctx.lineWidth = 1.7;
      ctx.strokeStyle = paint;
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fillRect(14, height / 2 + radius * tilt - 3, 6, 2.6);
      ctx.transform(c, s * tilt, -s, c * tilt, 0, 0);
      disk(ctx, radius, gradient(ctx, 40, 46, ['#4489cd', '#1c4c92']), '#a5e4ff');
      disk(ctx, 37, '#204888', paint);
      disk(ctx, 29, '#193964', '#467ec3');
      disk(ctx, 14, '#68bbeb', '#bef5ff');
      ctx.restore();
    }
  }
  ctx.restore();
}

export function drawServices(
  canvas: HTMLCanvasElement, selected: Service, states: Record<Service, Tone>, x: number, y: number,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const scale = Math.max(1, Math.min(3, (canvas.clientWidth * window.devicePixelRatio) / 640));
  const width = Math.round(640 * scale);
  if (canvas.width !== width) {
    canvas.width = width;
    canvas.height = Math.round(350 * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, 640, 350);
  for (const id of ['nodes', 'postgres', 'redis'] as const) {
    model(ctx, id, states[id], selected === id, 0.63 + 0.24 * x, 0.485 + 0.105 * y);
  }
}
