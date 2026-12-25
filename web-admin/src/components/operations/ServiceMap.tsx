import { Boxes, Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { serviceHealth, type Operations, type Service } from '@/lib/operations';
import { drawServices } from './scene';

const services = ['nodes', 'postgres', 'redis'] as const;
const routes = {
  postgres: 'M 302 155 L 239 191 L 196 191 L 116 237',
  redis: 'M 338 155 L 401 191 L 444 191 L 524 237',
};
const ms = (n?: number | null) => n == null ? '异常' : n.toFixed(1) + ' ms';

interface MapProps {
  data: Operations;
  selected: Service;
  select: (id: Service) => void;
}

export function ServiceMap({ data, selected, select }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const health = serviceHealth(data);
  const nodes = data.details?.nodes;
  const issues = nodes?.filter((n) => n.issue).length ?? 0;
  const labels = {
    nodes: ['节点', !nodes ? '未知' : !nodes.length ? '暂无节点' : issues
      ? issues + ' 异常' : nodes.filter((n) => n.online).length + '/' + nodes.length + ' 在线'],
    postgres: ['PostgreSQL', ms(data.postgres_ms)],
    redis: ['Redis', health.redis === 'idle' ? '未启用' : ms(data.redis_ms)],
  };

  useEffect(() => {
    const el = canvas.current;
    const container = stage.current;
    if (!el || !container) return;
    const states = serviceHealth(data);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let x = 0, y = 0, nextX = 0, nextY = 0, frame = 0;
    const draw = () => drawServices(el, selected, states, x, y);
    const step = () => {
      frame = 0;
      x += (nextX - x) * 0.14;
      y += (nextY - y) * 0.14;
      draw();
      if (Math.abs(x - nextX) + Math.abs(y - nextY) > 0.005) frame = requestAnimationFrame(step);
    };
    const move = (event: PointerEvent) => {
      if (paused || reduced.matches || event.pointerType === 'touch') return;
      const rect = container.getBoundingClientRect();
      nextX = (event.clientX - rect.left) / rect.width * 2 - 1;
      nextY = (event.clientY - rect.top) / rect.height * 2 - 1;
      if (!frame) frame = requestAnimationFrame(step);
    };
    const reset = () => {
      nextX = nextY = 0;
      if (reduced.matches) x = y = 0;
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
  }, [data, selected, paused]);

  return (
    <div className="ops-map" data-paused={paused}>
      <div className="ops-map-header">
        <h2><Boxes size={16} />服务拓扑</h2>
        <button type="button" className="ops-motion" onClick={() => setPaused(!paused)}
          aria-label={paused ? '开启动效' : '暂停动效'} title={paused ? '开启动效' : '暂停动效'}>
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
      </div>
      <div ref={stage} className="ops-stage" role="group" aria-label="切换服务详情">
        <svg className="ops-network" viewBox="0 0 640 350" aria-hidden="true">
          <defs>
            <pattern id="ops-grid" width="64" height="36" patternUnits="userSpaceOnUse">
              <path d="M0 18 32 0 64 18 32 36Z" stroke="#82c2ff" opacity=".12" strokeWidth=".75" fill="none" />
              <circle cx="32" cy="0" r="1.6" fill="#86c5ff" opacity=".45" />
            </pattern>
            <radialGradient id="ops-mist">
              <stop offset="0.1" stopColor="white" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </radialGradient>
            <mask id="ops-fade"><ellipse cx="320" cy="194" rx="435" ry="205" fill="url(#ops-mist)" /></mask>
          </defs>
          <rect width="640" height="350" fill="url(#ops-grid)" mask="url(#ops-fade)" />
          {(['postgres', 'redis'] as const).map((id) => (
            <g key={id} className={'ops-lane ops-' + health[id]}>
              <path d={routes[id]} transform="translate(0 8)" opacity=".3" />
              <path d={routes[id]} strokeWidth="2" />
              {health[id] === 'ok' && <path d={routes[id]} className="ops-signal" strokeWidth="3" />}
            </g>
          ))}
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
