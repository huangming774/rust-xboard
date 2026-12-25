import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { adminPathParams, apiClient, unwrapEnvelope, type Schemas } from '@/api/client';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/controls';
import { Input, Select } from '@/components/ui/input';
import { AdminChartSkeleton, AdminKpiGridSkeleton } from '@/components/ui/skeleton';
import { OpsDigests } from '@/components/OpsDigests';
import { Metric, Panel, ReadError, Table, ratio } from '@/components/Centre';
import { useConfirm } from '@/components/ui/useConfirm';
import { centsToYuanString, formatBytes, formatCents, parseYuanToCents } from '@/lib/format';
import { businessTotals, exportBusiness } from '@/lib/business';
import { useToast } from '@/providers/toast';

const grains = [
  { value: 'day', label: '日' }, { value: 'week', label: '周' },
  { value: 'month', label: '月' }, { value: 'year', label: '年' },
];
const dateBack = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

function Expenses({ data, start, end }: { data: Schemas['BusinessReport']; start: string; end: string }) {
  const { confirm, dialog } = useConfirm();
  const toast = useToast();
  const cache = useQueryClient();
  const [id, setId] = useState('');
  const [day, setDay] = useState(end);
  const [input, setInput] = useState('');
  const amount = parseYuanToCents(input);
  const selected = data.nodes.find((n) => n.current_node && n.id === Number(id));
  const previous = data.entries.find((e) => e.server_id === Number(id) && e.booked_on === day);
  const save = useMutation({
    mutationFn: async (body: Schemas['CostEntry']) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/insights/cost', {
      params: { path: adminPathParams() }, body,
    })),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['admin', 'insights'] });
      toast.success('节点成本已更新');
      setInput('');
    },
  });
  return (
    <form className="mt-4 space-y-3 border-t border-border pt-4" onSubmit={(event) => {
      event.preventDefault();
      if (!selected || amount == null || amount < 0 || !day) return;
      const details = selected.name + ' · ' + day + '，' + (previous ? '将原金额 ' + formatCents(previous.amount, data.symbol) + ' 修改为 ' : '登记 ') + formatCents(amount, data.symbol);
      confirm('确认记入成本', details, () => save.mutateAsync({ server_id: selected.id, amount, booked_on: day }));
    }}>
      {dialog}
      <div className="grid items-end gap-3 text-xs text-secondary sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]">
        <label className="grid gap-1.5">节点
          <Select
            aria-label="节点"
            placeholder="选择节点"
            value={id || null}
            onValueChange={(next) => setId(next ?? '')}
            items={data.nodes.filter((n) => n.current_node).map((n) => ({
              value: String(n.id),
              label: `${n.name} #${n.id}`,
            }))}
          />
        </label>
        <label className="grid gap-1.5">入账日（UTC）
          <Input type="date" required min={start} max={end} value={day} onValueChange={setDay} />
        </label>
        <label className="grid gap-1.5">当日成本（{data.symbol}）
          <Input aria-label="当日成本" required inputMode="decimal" value={input} onValueChange={setInput}
            placeholder={previous ? centsToYuanString(previous.amount) : '0.00'} />
        </label>
        <Button type="submit" disabled={!selected || amount == null || amount < 0 || save.isPending}>{previous ? '修改成本' : '登记成本'}</Button>
      </div>
      <p className="text-xs text-secondary">按节点与日期记账，同日只保留一笔。月租可在账单日一次录入。{previous && '该日已登记 ' + formatCents(previous.amount, data.symbol)}</p>
    </form>
  );
}

export function InsightsPage() {
  const [start, setStart] = useState(() => dateBack(29));
  const [end, setEnd] = useState(() => dateBack(0));
  const [grain, setGrain] = useState('day');
  const valid = !!start && !!end && start <= end && end <= dateBack(0) && Date.parse(end) - Date.parse(start) <= 3660 * 86400000;
  const query = useQuery({
    queryKey: ['admin', 'insights', start, end, grain],
    enabled: valid,
    queryFn: async ({ signal }) => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/insights/report', {
      params: { path: adminPathParams(), query: { start, end, grain } }, signal,
    })),
    staleTime: 30_000,
  });
  const report = valid ? query.data : undefined;
  const s = report?.summary;
  const totals = report && businessTotals(report, start);
  const money = (n: number | null | undefined) => n == null ? '—' : formatCents(n, report?.symbol);
  return (
    <div className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">运营数据中心</h1>
          <p className="mt-1 text-sm text-secondary">按 UTC 自然日统计，含所选首尾两天。</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!valid} loading={query.isFetching} onClick={() => void query.refetch()}><RefreshCw />刷新</Button>
          <Button type="button" size="sm" disabled={!report || query.isError} onClick={() => report && exportBusiness(report,start,end,grain)}><Download />导出 CSV</Button>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-40">
            <Input aria-label="开始日期" type="date" max={end} size="sm" value={start} onValueChange={setStart} />
          </div>
          <span className="text-xs text-secondary">至</span>
          <div className="w-40">
            <Input aria-label="结束日期" type="date" min={start} max={dateBack(0)} size="sm" value={end} onValueChange={setEnd} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
        {[7,30,90,365].map((n) => <Button key={n} type="button" variant="outline" size="sm" onClick={() => {
          setStart(dateBack(n-1)); setEnd(dateBack(0)); setGrain(n === 365 ? 'month' : 'day');
        }}>近{n}天</Button>)}
        </div>
      </div>
      {!valid ? <p role="alert">请检查日期顺序，最长可查询十年。</p> : query.isError ? <ReadError query={query} /> :
        !report || !s || !totals ? (
          <div className="space-y-5">
            <AdminKpiGridSkeleton count={3} />
            <AdminChartSkeleton />
          </div>
        ) : <>
          <Panel title="实收趋势" tools={<SegmentedControl className="max-w-full" aria-label="营收周期" items={grains} value={grain} onValueChange={setGrain} />}>
            <div className="flex flex-wrap gap-x-10 gap-y-3">
              <Metric label="订单实收" value={money(totals.revenue)} hint={totals.orders + ' 笔付费订单'} />
              <Metric label="已录入节点成本" value={money(totals.cost)} hint={totals.missing ? totals.missing + ' 个节点未录入' : '已覆盖报表内所有节点'} />
              <Metric label="估算毛利" value={totals.missing ? '—' : money(totals.revenue - totals.cost)} hint={totals.missing ? '成本未录全' : '实收减节点成本'} />
            </div>
            <div className="mt-6 h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={report.trend} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                  <defs><linearGradient id="insight-receipts" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.27} /><stop offset="100%" stopColor="var(--brand)" stopOpacity={0.015} />
                  </linearGradient></defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 5" />
                  <XAxis dataKey="day" tickFormatter={(day: string) => grain === 'year' ? day.slice(0,4) : grain === 'month' ? day.slice(0,7) : day.slice(5)}
                    tick={{ fill: 'var(--secondary)', fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={27} />
                  <YAxis width={68} tickFormatter={(v: number) => (v / 100).toLocaleString()} axisLine={false} tickLine={false}
                    tick={{ fill: 'var(--secondary)', fontSize: 11 }} />
                  <Tooltip formatter={(value) => [money(Number(value)), '实收']} contentStyle={{ background: 'color-mix(in srgb, var(--surface) 78%, transparent)', backdropFilter: 'blur(14px)', borderColor: 'var(--border)', borderRadius: 14 }} />
                  <Area type="linear" dataKey="revenue" stroke="var(--brand)" strokeWidth={2.5} fill="url(#insight-receipts)"
                    dot={report.trend.length <= 15} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs leading-5 text-secondary">按支付时间计入已完成及已折抵订单的实收，排除余额抵扣、零元单与渠道手续费。周一为每周起点，首尾周期只统计所选日期内的收入。</p>
          </Panel>

          <OpsDigests />
          <Panel title="用户转化与留存">
            <div className="grid grid-cols-2 gap-5 lg:grid-cols-5">
              <Metric label="注册付费转化率" value={ratio(s.converted,s.registrations)} hint={s.converted + ' 人付费 / ' + s.registrations + ' 人注册'} />
              <Metric label="新增付费用户" value={s.first_payers} hint="首次实付发生在区间内" />
              <Metric label="到期续费率" value={ratio(s.renewed,s.due)} hint={s.renewed + ' 人续期 / ' + s.due + ' 人到期'} />
              <Metric label="流失率" value={ratio(s.due-s.renewed,s.due)} hint={s.due-s.renewed + ' 人到期未续'} />
              <Metric label="即将到期" value={s.expiring} hint="从现在起 7 天内" />
            </div>
            <p className="mt-5 text-xs leading-5 text-secondary">续费与流失自 {s.tracking_since.slice(0,10)} 开始记录。区间内每人按最近一次到期计算，截止期末已通过订单延长或转为长期有效的计入续费。无样本显示「—」。</p>
            <details className="mt-4 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm font-medium text-brand">查看即将到期用户（最近 100 人）</summary>
              <Table headings={['账户','用户 ID','到期时间 UTC']} empty={!report.expiring.length ? '未来七天暂无到期用户。' : undefined}>
                {report.expiring.map((u) => <tr key={u.id}><td>{u.email}</td><td>{u.id}</td><td>{u.expired_at.slice(0,16).replace('T',' ')}</td></tr>)}
              </Table>
            </details>
          </Panel>

          <div className="grid min-w-0 gap-5 xl:grid-cols-2">
            <Panel title="套餐销售排行">
              <Table headings={['按实收排序','销量','实收']} empty={!report.plans.length ? '这段时间还没有付费订单。' : undefined}>
                {report.plans.map((p,i) => <tr key={p.id}><td><span className="mr-2 text-xs text-brand">{i+1}</span>{p.name}</td><td>{p.orders}</td><td>{money(p.revenue)}</td></tr>)}
              </Table>
            </Panel>
            <Panel title="支付渠道成功率">
              <Table headings={['渠道','成功 / 发起','成功率']} empty={!report.channels.length ? '这段时间还没有发起渠道支付。' : undefined}>
                {report.channels.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.paid} / {c.attempts}</td><td>{ratio(c.paid,c.attempts)}</td></tr>)}
              </Table>
              <p className="mt-3 text-xs leading-5 text-secondary">同一渠道按订单去重，成功指截止期末由该渠道完成收款，人工补单不计入成功。</p>
            </Panel>
          </div>
          <Panel title="节点成本与利润">
            <p className="mb-4 text-xs leading-5 text-secondary">按节点实际流量占比分摊实收，估算毛利仅扣除已登记的节点成本。无流量或缺少成本时不估算该节点毛利。</p>
            {!totals.covered && <p role="status" className="mb-3 text-sm text-secondary">所选区间包含升级前可能已清理的流量记录，仅展示节点成本。请从 {totals.trafficSince} 或之后开始查询以查看分摊结果。</p>}
            <Table headings={['节点','流量','分摊实收','节点成本','估算毛利']} empty={!totals.nodes.length ? '添加节点后可在这里登记成本。' : undefined}>
              {totals.nodes.map((n) => <tr key={n.id}><td>{n.name} <span className="text-xs text-secondary">#{n.id}</span></td>
                <td>{totals.covered ? formatBytes(n.bytes) : '—'}</td><td>{money(n.share)}</td><td>{n.cost == null ? '未录入' : money(n.cost)}</td>
                <td className={n.profit != null && n.profit < 0 ? 'text-danger' : ''}>{money(n.profit)}</td></tr>)}
            </Table>
            <Expenses key={start + end} data={report} start={start} end={end} />
          </Panel>
        </>}
    </div>
  );
}
