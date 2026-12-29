import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { OperationsAssistant } from '@/components/operations/OperationsAssistant';
import { Activity, BellRing, Boxes, CheckCircle2, ChevronRight, Globe2, HardDrive, Pause, Play, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { Panel, ReadError, Table } from '@/components/Centre';
import { DispatchPanel, useDispatchOverview } from '@/components/operations/DispatchPanel';
import { IncidentDrawer } from '@/components/operations/IncidentDrawer';
import { ServiceInspector } from '@/components/operations/ServiceInspector';
import { ServiceMap } from '@/components/operations/ServiceMap';
import '@/components/operations/operations.css';
import { GlobePanel } from '@/components/operations/globe/GlobePanel';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/controls';
import { SearchField } from '@/components/ui/input';
import { AdminKpiGridSkeleton } from '@/components/ui/skeleton';
import { useConfirm } from '@/components/ui/useConfirm';
import { formatBytes } from '@/lib/format';
import { locate } from '@/lib/globe';
import { freshLoad, incidentChanges, nodeStatus, type IncidentSnapshot, type Service } from '@/lib/operations';
import { useToast } from '@/providers/toast';

const windows = [{ value: '1', label: '24 小时' }, { value: '7', label: '7 天' }, { value: '30', label: '30 天' }];
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });
const rate = (n?: number | null) => n == null ? '—' : formatBytes(n) + '/s';
const age = (t?: number | null) => {
  if (!t) return '未上报';
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - t));
  return seconds < 60 ? '刚刚' : seconds < 3600 ? Math.floor(seconds / 60) + ' 分钟前' : new Date(t * 1000).toLocaleString('zh-CN');
};
function Usage({ value }: { value?: number | null }) {
  if (value == null) return <>—</>;
  return <span className="inline-flex w-16 flex-col gap-1">
    {value.toFixed(1)}%
    <span className="h-1 overflow-hidden rounded-full bg-subtle">
      <span className={'block h-full rounded-full ' + (value >= 90 ? 'bg-danger' : 'bg-brand')} style={{ width: Math.max(0, Math.min(100, value)) + '%' }} />
    </span>
  </span>;
}

export function OperationsPage() {
  const [days, setDays] = useState('7');
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [alertsOnly, setAlertsOnly] = useState(false);
  const [service, setService] = useState<Service>('nodes');
  const [map, setMap] = useState(true);
  const [paused, setPaused] = useState(false);
  const [demo, setDemo] = useState(false);
  const [drawer, setDrawer] = useState<Schemas['Incident'] | 'tests'>();
  const [selectedId, setSelectedId] = useState<number>();
  const lastPoll = useRef(0);
  const lastIncidents = useRef<IncidentSnapshot | null>(null);
  const { confirm, dialog } = useConfirm();
  const cache = useQueryClient();
  const toast = useToast();
  const query = useQuery({
    queryKey: ['admin', 'operations', days, page],
    queryFn: async ({ signal }) => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/system/operations', {
      params: { path: adminPathParams(), query: { days: Number(days), page } }, signal,
    })),
    refetchInterval: 30_000,
    retry: 1,
  });
  const retry = useMutation({
    mutationFn: async (id: number) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/system/retryJob', {
      params: { path: adminPathParams() }, body: { id },
    })),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['admin', 'operations'] });
      toast.success('任务已重新入队');
    },
  });

  const data = query.data;
  const details = data?.details;
  const dispatch = useDispatchOverview(!!details);
  const dispatchStatus = new Map<number, string>();
  if (dispatch.isSuccess) {
    for (const item of dispatch.data.blocked) dispatchStatus.set(item.server_id, '保护中 · 保留分发');
    for (const item of dispatch.data.paused) dispatchStatus.set(item.server_id, '已暂停分发');
    for (const item of dispatch.data.pending) {
      if (item.server_id != null) dispatchStatus.set(item.server_id, item.action === 'pause' ? '暂停待审批' : '已暂停 · 恢复待审批');
    }
  }
  useEffect(() => {
    if (!details || query.dataUpdatedAt <= lastPoll.current) return;
    lastPoll.current = query.dataUpdatedAt;
    const { snapshot, opened, recovered } = incidentChanges(lastIncidents.current, details.incidents);
    lastIncidents.current = snapshot;
    if (opened.length) toast.error(opened.length === 1 ? opened[0].server_name + ' · ' + opened[0].reason
      : opened.length + ' 个节点出现异常，请查看故障记录');
    if (recovered.length) toast.success(recovered.length === 1 ? recovered[0].server_name + ' 已恢复'
      : recovered.length + ' 个节点已恢复');
  }, [details, query.dataUpdatedAt, toast]);
  const uptime = new Map(details?.availability.map((row) => [row.server_id, row]));
  const open = details?.incidents.filter((incident) => !incident.closed_at) ?? [];
  const currentIssues = details?.nodes.filter((n) => n.issue).length ?? 0;
  const online = details?.nodes.filter((n) => n.online).length ?? 0;
  const queued = details?.queues.reduce((t, q) => t + q.pending, 0) ?? 0;
  const failures = details?.queues.reduce((t, q) => t + q.failed, 0) ?? 0;
  const now = Date.now() / 1000;
  const unresolved = new Set(open.map((incident) => incident.server_id));
  const allNodes = [...(details?.nodes ?? [])].sort((a,b) =>
    Number(!!b.issue) - Number(!!a.issue) || Number(unresolved.has(b.id)) - Number(unresolved.has(a.id))
    || Number(a.online) - Number(b.online));
  const nodes = allNodes.filter((n) => (!alertsOnly || n.issue || unresolved.has(n.id))
    && n.name.toLowerCase().includes(keyword.trim().toLowerCase()));
  const selected = allNodes.find((n) => n.id === selectedId)
    ?? (map ? allNodes.find(n => n.issue && locate(n)) ?? allNodes.find(n => n.online && locate(n))
      ?? allNodes.find(n => locate(n)) : undefined)
    ?? allNodes.find((n) => n.issue && freshLoad(n, now))
    ?? allNodes.find((n) => freshLoad(n, now)) ?? allNodes[0];
  const inspect = (id: number) => {
    if (!allNodes.some(node => node.id === id)) {
      toast.error('该节点已停用或暂不在当前监控列表中');
      return;
    }
    setDemo(false);
    setSelectedId(id);
    setService('nodes');
    document.getElementById('ops-overview')?.scrollIntoView({ block: 'start' });
  };
  return (
    <div className="min-w-0 space-y-5">
      {dialog}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">自动化运维中心</h1>
          <p className="mt-1 text-sm text-secondary">每 30 秒刷新{query.dataUpdatedAt ? '，最近更新 ' + new Date(query.dataUpdatedAt).toLocaleTimeString() : ''}</p>
        </div>
        <div className="flex w-full min-w-0 items-center gap-2 min-[615px]:w-[342px]">
          <SegmentedControl className="w-full flex-1" aria-label="故障与可用率范围" items={windows} value={days} onValueChange={setDays} />
          <Button type="button" aria-label="刷新" className="shrink-0" variant="outline" size="sm" loading={query.isFetching || dispatch.isFetching} onClick={() => {
            void query.refetch();
            if (details) void dispatch.refetch();
          }}>
            <RefreshCw /><span className="max-[370px]:hidden">刷新</span>
          </Button>
        </div>
      </header>
      {query.isError && <ReadError query={query} />}
      {!data && !query.isError && <AdminKpiGridSkeleton count={5} />}
      {data && <>
        <section id="ops-overview" className="ops-console scroll-mt-5" aria-label="当前运行状态">
          {query.isError && <p role="alert" className="ops-alert">刷新失败，当前展示上次成功获取的数据。</p>}
          {!details && <p role="alert" className="ops-alert">PostgreSQL 探测失败，节点与任务数据暂时不可用。</p>}
          <div className="geo-nav" role="group" aria-label="运维视图">
            <button type="button" aria-pressed={map} onClick={() => setMap(true)}><Globe2 />全球节点</button>
            <button type="button" aria-pressed={!map} onClick={() => { setMap(false); setDemo(false); }}><Boxes />服务拓扑</button>
            {!map && <button type="button" className="ops-motion" onClick={() => setPaused(!paused)}
              aria-label={paused ? '开启动效' : '暂停动效'} title={paused ? '开启动效' : '暂停动效'}>
              {paused ? <Play /> : <Pause />}<span>{paused ? '开启动效' : '暂停动效'}</span>
            </button>}
          </div>
          {map ? (
            <GlobePanel nodes={details?.nodes} selected={selected} choose={setSelectedId}
              incidents={details?.incidents} demo={demo} setDemo={setDemo}
              updated={query.dataUpdatedAt} stale={query.isError} />
          ) : (
            <div className="ops-overview">
              <ServiceMap data={data} selected={service} select={setService} paused={paused} />
              <ServiceInspector data={data} node={selected} chooseNode={setSelectedId} selected={service} updated={query.dataUpdatedAt} />
            </div>
          )}
          <div className="ops-summary">
            <a href="#node-load" onClick={() => { setAlertsOnly(false); setKeyword(''); }}>
              <span><CheckCircle2 />节点在线</span>
              <b>{details ? online : '—'} {details && <small>/ {details.nodes.length}</small>}</b>
            </a>
            <a href="#incidents">
              <span><TriangleAlert />未恢复故障</span>
              <b className={open.length || currentIssues ? 'ops-error' : ''}>{details ? open.length : '—'} {details && <small>实时异常 {currentIssues}</small>}</b>
            </a>
            <a href="#latency"><span><Activity />最慢接口 P95</span>
              <b>{data.routes.length ? data.routes[0].p95_ms.toFixed(1) : '—'} <small>ms</small></b></a>
            <a href="#jobs"><span><HardDrive />等待任务</span><b>{details ? queued : '—'} {details && <small className={failures ? 'ops-error' : ''}>失败 {failures}</small>}</b></a>
          </div>
        </section>
        <OperationsAssistant />
        {details && <>
          {drawer && <IncidentDrawer key={drawer === 'tests' ? drawer : drawer.id} settings={details}
            incident={drawer === 'tests' ? undefined : details.incidents.find((i) => i.id === drawer.id) ?? drawer}
            close={() => setDrawer(undefined)} />}
          <div className="ops-notifications">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <a href="#incidents" className="inline-flex items-center gap-2 text-sm font-semibold"><BellRing size={16} className="text-brand" />异常与恢复通知<ChevronRight size={14} /></a>
              {([['Telegram', details.telegram], ['邮件', details.email], ['Webhook', details.webhook]] as const).map(([name, on]) =>
                <span key={name} className="inline-flex items-center gap-1.5 text-xs text-secondary">
                  <i className={'h-1.5 w-1.5 rounded-full ' + (on ? 'bg-success' : 'bg-muted/50')} />{name} {on ? '已配置' : '未配置'}
                </span>)}
              <Link className="text-xs text-brand sm:ms-auto" to="/settings">通知设置</Link>
              <Button type="button" size="sm" variant="outline" onClick={() => setDrawer('tests')}>通知测试</Button>
            </div>
            {open.length > 0 && <div className="mt-3 space-y-1 border-t border-border pt-3 text-xs leading-5">
              {open.slice(0, 3).map((i) => <button type="button" key={i.id} onClick={() => setDrawer(i)} className="block break-words text-start text-danger hover:underline">{i.server_name} · {i.reason}，始于 {time(i.opened_at)}</button>)}
            </div>}
          </div>
          <DispatchPanel query={dispatch} inspect={inspect} />
          <section id="node-load" className="scroll-mt-5">
          <Panel title="节点与机器负载" tools={
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <button type="button" aria-pressed={alertsOnly} className="ops-filter" onClick={() => setAlertsOnly(!alertsOnly)}>
                仅看异常
              </button>
              <div className="min-w-0 flex-1 sm:w-52 sm:flex-auto">
              <SearchField
                aria-label="筛选节点"
                placeholder="搜索节点名称"
                size="sm"
                value={keyword}
                onValueChange={setKeyword}
              />
              </div>
            </div>
          }>
            <div className="divide-y divide-border sm:hidden">
              {!nodes.length && <p className="py-4 text-sm text-secondary">没有匹配的节点。</p>}
              {nodes.map((node) => {
                const samples = uptime.get(node.id);
                const fresh = freshLoad(node, now);
                return (
                  <details key={node.id} className="py-3 text-sm">
                    <summary className="cursor-pointer">
                      <span className="font-semibold">{node.name}</span>
                      <span className={'float-end text-xs ' + (node.issue ? 'text-danger' : node.online && !unresolved.has(node.id) ? 'text-success' : 'text-warning')}>
                        {nodeStatus(node, unresolved.has(node.id))}
                      </span>
                      {dispatchStatus.has(node.id) && <p className="mt-1 text-xs text-warning">{dispatchStatus.get(node.id)}</p>}
                      <p className="mt-1.5 text-xs text-secondary">
                        {age(node.last_seen)} · {samples ? '可用率 ' + (100 * samples.online / samples.samples).toFixed(2) + '%，采样 ' + samples.samples + ' 次' : '等待可用率采样'}
                      </p>
                    </summary>
                    <div className="my-3 flex flex-wrap justify-between gap-2 text-xs">
                      {([['CPU',node.cpu],['内存',node.memory],['磁盘',node.disk]] as const).map(([label,value]) =>
                        <div key={label} className="grid gap-2"><span>{label}</span>{fresh ? <Usage value={value} /> : '—'}</div>)}
                    </div>
                    <p className="text-xs">{node.averaged ? '节点均速' : '机器带宽'}　↓ {rate(node.rx)}　↑ {rate(node.tx)}</p>
                    <button className="mt-2 py-1 text-xs text-brand" type="button" onClick={() => inspect(node.id)}>{map ? '在地图中查看' : '在拓扑中查看'}</button>
                  </details>
                );
              })}
            </div>
            <div className="hidden sm:block">
            <Table headings={['节点 / 最近心跳','状态','CPU','内存','磁盘','入站 / 出站','可用率','采样数']}
              empty={nodes.length ? undefined : keyword || alertsOnly ? '没有匹配的节点。' : '暂无启用的节点。'}>
              {nodes.map((n) => {
                const samples = uptime.get(n.id);
                const fresh = freshLoad(n, now);
                return <tr key={n.id} className={selected?.id === n.id && !demo && (map || service === 'nodes') ? 'bg-brand-soft' : ''}>
                  <td><button type="button" className="font-medium text-brand hover:underline" onClick={() => inspect(n.id)}>{n.name}</button><p className="mt-1 text-xs text-secondary">{age(n.last_seen)}</p></td>
                  <td className={n.issue ? 'text-danger' : n.online && !unresolved.has(n.id) ? 'text-success' : 'text-warning'}>
                    {nodeStatus(n, unresolved.has(n.id))}
                    {dispatchStatus.has(n.id) && <p className="mt-1 text-xs text-warning">{dispatchStatus.get(n.id)}</p>}
                  </td>
                  <td>{fresh ? <Usage value={n.cpu} /> : '—'}</td><td>{fresh ? <Usage value={n.memory} /> : '—'}</td>
                  <td>{fresh ? <Usage value={n.disk} /> : '—'}</td><td>{rate(n.rx)} / {rate(n.tx)}
                    {n.averaged && <p className="text-xs text-secondary">节点均速</p>}</td>
                  <td>{samples ? (100 * samples.online / samples.samples).toFixed(2) + '%' : '—'}</td><td>{samples?.samples ?? '—'}</td>
                </tr>;
              })}
            </Table>
            </div>
            <p className="mt-4 text-xs leading-5 text-secondary">每 5 分钟采样。可用率为所选时间内在线采样的占比，未采样时段不计入。优先显示关联机器带宽，缺少上报时按相邻采样的节点流量差计算均速。缺失或过期的数值显示「—」。</p>
          </Panel>
          </section>
          <section id="incidents" className="scroll-mt-5">
            <Panel title="历史故障与恢复" tools={<span className="text-xs text-secondary">最近 300 条，含尚未恢复的故障</span>}>
              <Table headings={['节点','原因','开始时间','结束时间','持续时间','处理结果']} empty={!details.incidents.length ? '所选时段没有记录到故障。' : undefined}>
                {details.incidents.map((i) => <tr key={i.id}>
                  <td><button type="button" className="text-start font-medium text-brand hover:underline" onClick={() => setDrawer(i)}>
                    {i.server_name} #{i.server_id}<span className="mt-1 block text-xs">查看时间线</span>
                  </button></td><td>{i.reason}</td><td>{time(i.opened_at)}</td>
                  <td>{i.closed_at ? time(i.closed_at) : '—'}</td>
                  <td>{Math.max(0,Math.floor(((i.closed_at ? Date.parse(i.closed_at) : Date.now()) - Date.parse(i.opened_at)) / 60000))} 分钟</td>
                  <td className={i.closed_at ? 'text-secondary' : 'text-danger'}>{i.resolution ?? '未恢复'}</td>
                </tr>)}
              </Table>
              <p className="mt-2 text-xs leading-5 text-secondary">心跳中断 30 分钟或 CPU、内存、磁盘任一达到 90% 时告警。资源回落至 85% 以下或心跳恢复后通知。Telegram 使用管理员绑定，邮件与 Webhook 由部署环境配置。</p>
            </Panel>
          </section>
          <section id="jobs" className="scroll-mt-5">
            <Panel title="任务队列" tools={<Link className="text-sm text-brand" to="/system">系统设置与审计</Link>}>
              <Table headings={['队列','等待中','执行中','失败','最长逾期']} empty={!details.queues.length ? '队列已清空，没有等待中或失败的任务。' : undefined}>
                {details.queues.map((q) => <tr key={q.name}><td>{q.name}</td><td>{q.pending}</td><td>{q.running}</td>
                  <td className={q.failed ? 'text-danger' : ''}>{q.failed}</td><td>{q.wait_seconds == null ? '—' : q.wait_seconds + ' 秒'}</td></tr>)}
              </Table>
              {(failures > 0 || page > 1) && <>
                <h3 className="mb-2 mt-6 text-sm font-semibold">失败任务</h3>
                <Table headings={['任务','失败时间','次数','原因','操作']}>
                  {details.failed.map((j) => <tr key={j.id}>
                    <td>{j.name} #{j.id}</td><td>{time(j.updated_at)}</td><td>{j.attempts}</td><td>{j.cause}</td>
                    <td>{j.retryable ? <Button variant="outline" size="sm" type="button" onClick={() => confirm('重新入队',
                      '将重新执行 ' + j.name + ' #' + j.id + '。已部分送达的通知可能重复发送。', () => retry.mutateAsync(j.id))}>重试</Button> : '需人工核查'}</td>
                  </tr>)}
                </Table>
                <div className="mt-3 flex items-center justify-end gap-3 text-sm">
                  <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page-1)}>上一页</Button>
                  第 {page} 页
                  <Button type="button" size="sm" variant="outline" disabled={page * 20 >= failures} onClick={() => setPage(page+1)}>下一页</Button>
                </div>
              </>}
            </Panel>
          </section>
        </>}
        <section id="latency" className="scroll-mt-5">
          <Panel title="接口响应时间" tools={<span className="text-xs text-secondary">当前实例最近 5 分钟 · 每个接口最多 2,048 个样本</span>}>
            <Table headings={['请求路径模板','采样数','P95（毫秒）']} empty={!data.routes.length ? '等待接口请求样本。' : undefined}>
              {data.routes.map((r) => <tr key={r.route}><td>{r.route}</td><td>{r.requests}</td>
                <td><span className="mr-3 inline-block h-1.5 w-24 overflow-hidden rounded bg-subtle text-start">
                  <span className="block h-full bg-brand" style={{ width: (r.p95_ms * 100 / (data.routes[0]?.p95_ms || 1)) + '%' }} />
                </span>{r.p95_ms.toFixed(2)}</td>
              </tr>)}
            </Table>
          </Panel>
        </section>
      </>}
    </div>
  );
}
