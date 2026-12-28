import { useEffect, useRef } from 'react';
import { serviceHealth, type Operations, type Service } from '@/lib/operations';
import { drawServices, positions } from './scene';

const services = ['nodes', 'postgres', 'redis'] as const;
const route = 'M 320 155 L 247 196 Q 239 201 230 201 H 209 Q 200 201 193 206 L 112 260';
const ms = (n?: number | null) => n == null ? '异常' : n.toFixed(1) + ' ms';

interface MapProps {
  data: Operations;
  selected: Service;
  select: (id: Service) => void;
  paused: boolean;
}

export function ServiceMap({ data, selected, select, paused }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pose = useRef({ x: 0, y: 0 });
  const health = serviceHealth(data);
  const nodes = data.details?.nodes;
  const issues = nodes?.filter((n) => n.issue).length ?? 0;
  const labels = {
    nodes: ['节点', !nodes ? '未知' : !nodes.length ? '未启用' : issues
      ? issues + ' 异常' : nodes.filter((n) => n.online).length + '/' + nodes.length + ' 在线'],
    postgres: ['PostgreSQL', ms(data.postgres_ms)],
    redis: ['Redis', health.redis === 'idle' ? '未启用' : ms(data.redis_ms)],
  };

  useEffect(() => {
    const el = canvas.current;
    const container = stage.current;
    if (!el || !container) return;
    const states = { nodes: health.nodes, postgres: health.postgres, redis: health.redis };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const view = pose.current;
    if (reduced.matches) view.x = view.y = 0;
    let nextX = view.x, nextY = view.y, frame = 0;
    const draw = () => drawServices(el, selected, states, view.x, view.y);
    const step = () => {
      frame = 0;
      view.x += (nextX - view.x) * 0.14;
      view.y += (nextY - view.y) * 0.14;
      draw();
      if (Math.abs(view.x - nextX) + Math.abs(view.y - nextY) > 0.005) frame = requestAnimationFrame(step);
    };
    const move = (event: PointerEvent) => {
      if (paused || reduced.matches || event.pointerType === 'touch') return;
      const rect = container.getBoundingClientRect();
      nextX = (event.clientX - rect.left) / rect.width * 2 - 1;
      nextY = (event.clientY - rect.top) / rect.height * 2 - 1;
      if (!frame) frame = requestAnimationFrame(step);
    };
    const reset = () => {
      if (paused && !reduced.matches) return;
      nextX = nextY = 0;
      if (reduced.matches) view.x = view.y = 0;
      if (!frame) frame = requestAnimationFrame(step);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    draw();
    container.addEventListener('pointermove', move);
    container.addEventListener('pointerleave', reset);
    reduced.addEventListener('change', reset);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      container.removeEventListener('pointermove', move);
      container.removeEventListener('pointerleave', reset);
      reduced.removeEventListener('change', reset);
    };
  }, [health.nodes, health.postgres, health.redis, selected, paused]);

  return (
    <div className="ops-map" data-paused={paused}>
      <div ref={stage} className="ops-stage" role="group" aria-label="切换服务详情">
        <svg className="ops-network" viewBox="0 0 640 374" aria-hidden="true">
          <defs>
            <path id="ops-trace" d="M-60 84 68 151 H126 L200 111 165 92 H108 L-15 25 M-40 281 29 248 V220 L79 192 M-36 365 42 323 H134 L170 303 M15 390 118 336 H204 L275 296 H290 M23 4 117 53 H172 L250 96" />
          </defs>
          {(['postgres', 'redis'] as const).map((id) => (
            <g key={id} transform={id === 'redis' ? 'translate(640 0) scale(-1 1)' : undefined}>
              <g className="ops-traces">
                <use href="#ops-trace" />
                <use href="#ops-trace" transform="translate(0 5)" opacity=".54" />
                <circle cx="165" cy="92" r="2" /><circle cx="290" cy="296" r="2" />
                <circle cx="79" cy="192" r="2" /><circle cx="117" cy="53" r="2" />
              </g>
              <g className={'ops-lane ops-' + health[id]}>
                <path d={route} strokeWidth="10" opacity=".1" />
                <path d={route} strokeWidth="1" transform="translate(0 6)" opacity=".62" />
                <path d={route} strokeWidth="2" />
                {health[id] === 'ok' && <path d={route} className="ops-signal" strokeWidth="3.2" />}
              </g>
            </g>
          ))}
          {services.map(id => <g key={id} transform={`translate(${positions[id].join(' ')}) scale(1 .405)`}
            className={`ops-orbit ops-${id} ops-${health[id]}`} data-selected={selected === id}>
            <circle r={id === 'nodes' ? 118 : 98} pathLength="360" />
          </g>)}
        </svg>
        <canvas ref={canvas} aria-hidden="true" />
        {services.map((id) => (
          <button key={id} type="button" className={`ops-object ops-${id} ops-${health[id]}`}
            aria-pressed={selected === id} aria-controls="ops-inspector" onClick={() => select(id)}>
            <span className="ops-tag">
              <span><i />{labels[id][0]}</span>
              <strong>{labels[id][1]}</strong>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
