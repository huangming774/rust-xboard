import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { ReadError } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/controls';
import { Dialog, DrawerContent } from '@/components/ui/dialog';
import { formatBytes } from '@/lib/format';
import { incidentWindow, type Metric, minute, seriesPath } from '@/lib/incidentTimeline';
import { Deliveries, type Channels } from './Deliveries';

type Incident = Schemas['Incident'];
type Timeline = Schemas['IncidentTimeline'];
const at = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });
const clock = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const metrics: Record<Metric, { title: string; color: string }> = {
  cpu: { title: 'CPU', color: '#82cbff' },
  memory: { title: '内存', color: '#48e4bf' },
  disk: { title: '磁盘', color: '#d6acff' },
  rx: { title: '入站', color: '#82cbff' },
  tx: { title: '出站', color: '#48e4bf' },
};
const resource: Metric[] = ['cpu', 'memory', 'disk'];
const network: Metric[] = ['rx', 'tx'];
const sources: Record<string, string> = { history: '机器历史', machine: '机器巡检', node: '节点巡检' };
const resolutionColor = (incident: Incident) => incident.resolution === '已恢复' ? '#48e4bf' : '#ffcc77';
const show = (n: number | null | undefined, bandwidth: boolean) => n == null ? '—'
  : bandwidth ? formatBytes(n) + '/s' : n.toFixed(1) + '%';

function Plot({ data, focus, bandwidth }: { data: Timeline; focus: number; bandwidth: boolean }) {
  const { incident, samples } = data;
  const keys = bandwidth ? network : resource;
  const { max, paths } = useMemo(() => {
    const max = bandwidth ? Math.max(1, ...samples.flatMap((s) => [s.rx ?? 0, s.tx ?? 0])) : 100;
    return { max, paths: keys.map((key) => seriesPath(samples, key, max)) };
  }, [samples, bandwidth, keys]);
  const size = Math.max(1, samples.length - 1);
  const eventPosition = (s: string) => Math.floor((Date.parse(s) - Date.parse(data.start)) / minute) * 1000 / size;
  const sample = samples[focus];
  const markers = [{ at: incident.opened_at, color: '#ff939d' }, { at: incident.closed_at, color: resolutionColor(incident) }];
  return <div className="relative">
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      <strong>{bandwidth ? '带宽' : '资源'}</strong>
      {keys.map((key) => <span key={key} style={{ color: metrics[key].color }}>
        {metrics[key].title} {show(sample?.[key], bandwidth)}
      </span>)}
      <span className="text-[#b4c7de] sm:ms-auto">{bandwidth ? sample?.averaged ? '节点均速' : sample?.rx != null || sample?.tx != null ? '机器均速' : '无带宽样本'
        : sources[sample?.source ?? ''] ?? '无负载样本'}</span>
    </div>
    <div className="relative h-[4.75rem] sm:h-28">
      <span className="absolute -left-14 -top-1 w-12 text-right text-[10px] text-[#b4c7de]">{bandwidth ? formatBytes(max) : '100%'}</span>
      <span className="absolute -bottom-1 -left-14 w-12 text-right text-[10px] text-[#b4c7de]">0</span>
      <svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        {[0, 25, 50, 75, 100].map((y) => <path key={y} d={'M0 ' + y + ' H1000'} stroke="#a6bbd430" />)}
        {!bandwidth && <>
          <path d="M0 10 H1000" stroke="#ff939da0" strokeDasharray="8 6" />
          <path d="M0 15 H1000" stroke="#ffcc7790" strokeDasharray="8 6" />
        </>}
        {paths.map((path, i) => <path key={keys[i]} d={path} fill="none" stroke={metrics[keys[i]].color}
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
        {markers.map((m) => {
          const x = m.at ? eventPosition(m.at) : -1;
          return x < 0 || x > 1000 ? null : <path key={m.color} d={'M' + x + ' 0 V100'} stroke={m.color} strokeWidth="2" vectorEffect="non-scaling-stroke" />;
        })}
        <path d={'M' + focus * 1000 / size + ' 0 V100'} stroke="#ecf5ff" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      </svg>
      {!paths.some(Boolean) && <span className="pointer-events-none absolute inset-0 grid place-items-center text-[#b4c7de]">无历史样本</span>}
    </div>
  </div>;
}

function Charts({ data }: { data: Timeline }) {
  const { samples, observations, incident } = data;
  const start = Date.parse(data.start);
  const span = Math.max(samples.length - 1, 1);
  const locate = (event: React.PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setIndex(Math.round((event.clientX - left) / width * span));
  };
  const [index, setIndex] = useState(() => {
    const opened = Date.parse(incident.opened_at);
    const closed = incident.closed_at ? Date.parse(incident.closed_at) : null;
    const event = opened >= start ? opened : closed && closed < Date.parse(data.end) ? closed : start;
    return Math.floor((event - start) / minute);
  });
  const focus = Math.min(samples.length - 1, Math.max(0, index));
  const ms = start + focus * minute;
  const current = observations.find((o) => Date.parse(o.at) === Math.floor(ms / (5 * minute)) * 5 * minute);
  const changes = observations.filter((o, i) => i && o.online != null && observations[i - 1].online != null
    && o.machine_id !== observations[i - 1].machine_id);
  return <>
    <div className="rounded-2xl bg-[#08152a] p-4 text-xs leading-5 text-[#eef7ff] tabular-nums sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{at(samples[focus].at)}</strong>
        <span className="text-[#b4c7de]">最近心跳 {current?.last_seen ? at(current.last_seen) : '—'}{current?.machine_id ? ' · 机器 #' + current.machine_id : ''}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 text-[#b4c7de]">
        <span className="text-[#ff939d]">┃异常 {clock(Date.parse(incident.opened_at))}</span>
        {incident.closed_at && <span style={{ color: resolutionColor(incident) }}>┃{incident.resolution} {clock(Date.parse(incident.closed_at))}</span>}
        <span>虚线 90% 告警 / 85% 恢复参考</span>
      </div>
      <div className="ms-14 mt-3 cursor-crosshair touch-pan-y space-y-3 sm:mt-4 sm:space-y-5 outline-offset-4 focus-visible:outline"
        role="slider" aria-label="选中采样时间" tabIndex={0} aria-valuemin={0} aria-valuemax={samples.length - 1}
        aria-valuenow={focus} aria-valuetext={at(samples[focus].at)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            setIndex(focus + (event.key === 'ArrowLeft' ? -1 : 1));
          }
        }}
        onPointerDown={locate} onPointerMove={locate}>
        <Plot data={data} focus={focus} bandwidth={false} />
        <Plot data={data} focus={focus} bandwidth />
        <div>
          <div className="relative h-2.5 overflow-hidden rounded bg-[#526681]" aria-label="心跳记录">
            {observations.map((o) => <span key={o.at} className="absolute top-0 h-full" style={{
              left: ((Date.parse(o.at) - start) / minute / span * 100) + '%',
              width: 500 / span + '%', background: o.online == null ? '#526681' : o.online ? '#48e4bf' : '#ff939d',
            }} />)}
            <span className="absolute inset-y-0 w-0.5 bg-white" style={{ left: focus / span * 100 + '%' }} />
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-[#b4c7de]">
            {[0, .33, .67, 1].map((p) => <span key={p}>{clock(start + Math.round(span * p) * minute)}</span>)}
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4">
        <strong>心跳 {current?.online == null ? '未知' : current.online ? '在线' : '离线'}</strong>
        <span className="text-[#48e4bf]">● 在线</span><span className="text-[#ff939d]">● 离线</span><span className="text-[#b4c7de]">● 未知</span>
      </div>
    </div>
    <div className="space-y-1 text-xs leading-5 text-secondary">
      <p>滑动或用方向键定位。机器历史按分钟显示资源峰值和带宽均值，缺少机器历史时使用 5 分钟巡检读数和节点均速。断线表示样本缺失。</p>
      {Date.parse(data.retained_from) > start && <p className="text-warning">仅保留最近 30 天采样，更早的时段无法显示。</p>}
      {changes.map((o) => <p key={o.at}>{at(o.at)} 观测到{o.machine_id ? '绑定机器 #' + o.machine_id : '解除机器绑定'}。</p>)}
    </div>
  </>;
}

function TimelineView({ incident }: { incident: Incident }) {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now);
  const { page, pages, start, end } = incidentWindow(incident, offset, now);
  const query = useQuery({
    queryKey: ['admin', 'timeline', incident.id, start, end],
    queryFn: async ({ signal }) => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/system/incidents/{id}/timeline', {
      params: { path: { ...adminPathParams(), id: incident.id }, query: { start, end } }, signal,
    })),
    retry: 1,
  });
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-secondary">{at(start)} 至 {at(end)}</span>
      <div className="flex flex-wrap items-center gap-1">
        {pages > 1 && <>
          <Button type="button" variant="ghost" size="sm" disabled={!page} onClick={() => setOffset(0)}>回到异常</Button>
          <Button type="button" variant="outline" size="sm" aria-label="上一天" disabled={!page} onClick={() => setOffset(page - 1)}><ChevronLeft /></Button>
          <span className="px-1 text-xs">{page + 1} / {pages}</span>
          <Button type="button" variant="outline" size="sm" aria-label="下一天" disabled={page === pages - 1} onClick={() => setOffset(page + 1)}><ChevronRight /></Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            const instant = Date.now();
            const first = incidentWindow(incident, 0, instant);
            setNow(instant);
            setOffset(incident.closed_at ? Math.floor((Date.parse(incident.closed_at) - Date.parse(first.start)) / (1440 * minute)) : first.pages - 1);
          }}>{incident.closed_at ? incident.resolution === '已恢复' ? '跳到恢复' : '跳到结束' : '查看最新'}</Button>
        </>}
        <Button type="button" size="sm" variant="outline" aria-label="刷新时间线" loading={query.isFetching}
          onClick={() => {
            const instant = Date.now();
            if (end === incidentWindow(incident, offset, instant).end) void query.refetch();
            setNow(instant);
          }}><RefreshCw /></Button>
      </div>
    </div>
    {query.isError && <ReadError query={query} />}
    {query.isPending && <p role="status" className="py-6 text-sm text-secondary">正在读取历史样本…</p>}
    {query.data && (query.data.samples.length ? <Charts key={start} data={query.data} /> : <p>无历史样本</p>)}
  </div>;
}

export function IncidentDrawer({ incident, settings, close }: { incident?: Incident; settings: Channels; close: () => void }) {
  const [tab, setTab] = useState('timeline');
  return <Dialog open title={incident ? '故障详情 · ' + incident.server_name + ' #' + incident.server_id : '通知测试'}
    onOpenChange={(open) => { if (!open) close(); }}>
    <DrawerContent>
      <div className="mx-auto max-h-[76dvh] w-full max-w-5xl space-y-4 overflow-y-auto px-1 pb-6">
        {incident && <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <strong>{incident.reason}</strong> · {incident.resolution ?? '尚未恢复'}
            <p className="mt-1 text-xs text-secondary">{at(incident.opened_at)} 至 {incident.closed_at ? at(incident.closed_at) : '现在'}</p>
          </div>
          <SegmentedControl aria-label="故障详情" value={tab} onValueChange={setTab}
            items={[{ value: 'timeline', label: '负载与心跳' }, { value: 'deliveries', label: '通知记录' }]} />
        </div>}
        {incident && tab === 'timeline' ? <TimelineView incident={incident} /> : <Deliveries settings={settings} incident={incident} />}
      </div>
    </DrawerContent>
  </Dialog>;
}
