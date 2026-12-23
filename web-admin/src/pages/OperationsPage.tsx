import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, unwrapEnvelope } from '@/api/client';
import { Metric, Panel, ReadError, Table } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/controls';
import { SearchField } from '@/components/ui/input';
import { AdminKpiGridSkeleton } from '@/components/ui/skeleton';
import { useConfirm } from '@/components/ui/useConfirm';
import { formatBytes } from '@/lib/format';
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
      <span className={'block h-full rounded-full ' + (value >= 90 ? 'bg-danger' : 'bg-brand')} style={{ width: value + '%' }} />
    </span>
  </span>;
}

export function OperationsPage() {
  const [days, setDays] = useState('7');
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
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
  const uptime = new Map(details?.availability.map((row) => [row.server_id, row]));
  const open = details?.incidents.filter((incident) => !incident.closed_at) ?? [];
  const currentIssues = details?.nodes.filter((n) => n.issue).length ?? 0;
  const online = details?.nodes.filter((n) => n.online).length ?? 0;
  const queued = details?.queues.reduce((t, q) => t + q.pending, 0) ?? 0;
  const failures = details?.queues.reduce((t, q) => t + q.failed, 0) ?? 0;
  const redis = data?.redis_state === 'disabled' ? '未启用' : data?.redis_ms == null ? '连接异常' : '正常';
  const now = Date.now() / 1000;
  const nodes = (details?.nodes ?? []).filter((n) => n.name.toLowerCase().includes(keyword.trim().toLowerCase()))
    .sort((a,b) => Number(a.online) - Number(b.online) || Number(!!b.issue) - Number(!!a.issue));
  return (
    <div className="min-w-0 space-y-5">
      {dialog}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">自动化运维中心</h1>
          <p className="mt-1 text-sm text-secondary">每 30 秒刷新{query.dataUpdatedAt ? '，最近更新 ' + new Date(query.dataUpdatedAt).toLocaleTimeString() : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl aria-label="故障与可用率范围" items={windows} value={days} onValueChange={setDays} />
          <Button type="button" variant="outline" size="sm" loading={query.isFetching} onClick={() => void query.refetch()}><RefreshCw />刷新</Button>
        </div>
      </header>
      {query.isError && <ReadError query={query} />}
      {!data && !query.isError && <AdminKpiGridSkeleton count={5} />}
      {data && <>
        <Panel title="当前运行状态" tools={<Link className="text-sm text-brand" to="/system">系统设置与审计</Link>}>
          {details ? (
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 xl:grid-cols-5">
              <Metric label="节点在线" value={online + ' / ' + details.nodes.length}
                hint={<a href="#incidents" className={open.length || currentIssues ? 'text-danger' : 'text-success'}>{currentIssues} 个实时异常 · {open.length} 条未恢复</a>} />
              <Metric label="PostgreSQL" value={data.postgres_ms?.toFixed(1) + ' ms'} hint={'连接池占用 ' + (data.pool_size - data.pool_idle) + ' / ' + data.pool_limit} />
              <Metric label={data.redis_cluster ? 'Redis Cluster' : 'Redis'} value={redis}
                hint={data.redis_ms == null ? (data.redis_state === 'disabled' ? '仅使用 PostgreSQL' : '请检查缓存连接') : 'PING ' + data.redis_ms.toFixed(1) + ' ms'} />
              <Metric label="最慢接口 P95" value={data.routes.length ? data.routes[0]!.p95_ms.toFixed(1) + ' ms' : '—'} hint={<a href="#latency" className="text-brand">查看各接口延迟</a>} />
              <Metric label="等待处理的任务" value={queued} hint={<a href="#jobs" className={failures ? 'text-danger' : 'text-success'}>{failures} 个失败任务</a>} />
            </div>
          ) : <p role="alert" className="text-danger">PostgreSQL 探测失败，节点与任务数据暂时不可用。Redis {redis}。</p>}
          {open.length > 0 && <div className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
            {open.slice(0,3).map((incident) => <p key={incident.id} className="break-words text-danger">{incident.server_name} · {incident.reason}，始于 {time(incident.opened_at)}</p>)}
          </div>}
        </Panel>
        {details && <>
          <Panel title="节点与机器负载" tools={
            <div className="w-52">
              <SearchField
                aria-label="筛选节点"
                placeholder="搜索节点名称"
                size="sm"
                value={keyword}
                onValueChange={setKeyword}
              />
            </div>
          }>
            <div className="divide-y divide-border sm:hidden">
              {!nodes.length && <p className="py-4 text-sm text-secondary">没有匹配的节点。</p>}
              {nodes.map((node) => {
                const samples = uptime.get(node.id);
                const fresh = node.sample_at && node.sample_at > now - 600;
                return (
                  <details key={node.id} className="py-3 text-sm">
                    <summary className="cursor-pointer">
                      <span className="font-semibold">{node.name}</span>
                      <span className={'float-end text-xs ' + (node.issue ? 'text-danger' : node.online ? 'text-success' : 'text-warning')}>
                        {node.issue ?? (node.online ? '在线' : node.initializing ? '等待上报' : '心跳延迟')}
                      </span>
                      <p className="mt-1.5 text-xs text-secondary">
                        {age(node.last_seen)} · {samples ? '可用率 ' + (100 * samples.online / samples.samples).toFixed(2) + '%，采样 ' + samples.samples + ' 次' : '等待可用率采样'}
                      </p>
                    </summary>
                    <div className="my-3 flex flex-wrap justify-between gap-2 text-xs">
                      {([['CPU',node.cpu],['内存',node.memory],['磁盘',node.disk]] as const).map(([label,value]) =>
                        <div key={label} className="grid gap-2"><span>{label}</span>{fresh ? <Usage value={value} /> : '—'}</div>)}
                    </div>
                    <p className="text-xs">{node.averaged ? '节点均速' : '机器带宽'}　↓ {rate(node.rx)}　↑ {rate(node.tx)}</p>
                  </details>
                );
              })}
            </div>
            <div className="hidden sm:block">
            <Table headings={['节点 / 最近心跳','状态','CPU','内存','磁盘','入站 / 出站','可用率','采样数']}
              empty={nodes.length ? undefined : keyword ? '没有匹配的节点。' : '暂无启用的节点。'}>
              {nodes.map((n) => {
                const samples = uptime.get(n.id);
                const fresh = n.sample_at && n.sample_at > now - 600;
                return <tr key={n.id}>
                  <td><strong className="font-medium">{n.name}</strong><p className="mt-1 text-xs text-secondary">{age(n.last_seen)}</p></td>
                  <td className={n.issue ? 'text-danger' : n.online ? 'text-success' : 'text-warning'}>{n.issue ?? (n.online ? '在线' : n.initializing ? '等待上报' : '心跳延迟')}</td>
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
          <section id="incidents" className="scroll-mt-5">
            <Panel title="历史故障与恢复" tools={<span className="text-xs text-secondary">最近 300 条，含尚未恢复的故障</span>}>
              <Table headings={['节点','原因','开始时间','结束时间','持续时间','处理结果']} empty={!details.incidents.length ? '所选时段没有记录到故障。' : undefined}>
                {details.incidents.map((i) => <tr key={i.id}>
                  <td>{i.server_name} #{i.server_id}</td><td>{i.reason}</td><td>{time(i.opened_at)}</td>
                  <td>{i.closed_at ? time(i.closed_at) : '—'}</td>
                  <td>{Math.max(0,Math.floor(((i.closed_at ? Date.parse(i.closed_at) : Date.now()) - Date.parse(i.opened_at)) / 60000))} 分钟</td>
                  <td className={i.closed_at ? 'text-secondary' : 'text-danger'}>{i.resolution ?? '未恢复'}</td>
                </tr>)}
              </Table>
              <div className="mt-3 flex flex-wrap gap-4 border-t border-border pt-4 text-sm">
                <strong>通知配置</strong>
                {[['Telegram',details.telegram],['邮件',details.email],['Webhook',details.webhook]].map(([label,on]) =>
                  <span key={String(label)} className={on ? 'text-success' : 'text-secondary'}>{label} {on ? '已配置' : '未配置'}</span>)}
              </div>
              <p className="mt-2 text-xs leading-5 text-secondary">心跳中断 30 分钟或 CPU、内存、磁盘任一达到 90% 时告警。资源回落至 85% 以下或心跳恢复后通知。Telegram 使用管理员绑定，邮件与 Webhook 由部署环境配置。</p>
            </Panel>
          </section>
          <section id="jobs" className="scroll-mt-5">
            <Panel title="任务队列">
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
