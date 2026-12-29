import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, CirclePause, CirclePlay, ShieldCheck, SlidersHorizontal, UserCheck, Zap } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { Panel, ReadError } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/components/ui/useConfirm';
import { formatDateTime } from '@/lib/format';
import { useToast } from '@/providers/toast';

type Policy = Schemas['DispatchPolicy'];
type Action = Schemas['DispatchAction'];
type Decision = Schemas['DispatchDecision'];
const queryKey = ['admin', 'dispatch'] as const;
const modes = [
  { value: 'notify', label: '仅告警', Icon: BellRing, hint: '发送异常与恢复通知，保留当前分发状态。' },
  { value: 'auto', label: '自动处理', Icon: Zap, hint: '连续异常时暂停分发，稳定恢复后重新分发。' },
  { value: 'approval', label: '人工审批', Icon: UserCheck, hint: '暂停和恢复都需要管理员批准。' },
] as const;
const limits = [
  { field: 'fail_checks', label: '连续异常次数', min: 2, max: 10 },
  { field: 'recover_checks', label: '连续恢复次数', min: 2, max: 10 },
  { field: 'min_available', label: '每组最少健康节点数', min: 1, max: 100 },
] as const;
const views = [
  { value: 'pending', label: '待审批', empty: '暂无待审批的分发变更。' },
  { value: 'paused', label: '已暂停', empty: '暂无因故障暂停分发的节点。' },
  { value: 'blocked', label: '保护中', empty: '暂无因保护规则而保留分发的节点。' },
  { value: 'history', label: '处置记录', empty: '暂无已处理记录。' },
] as const;
type View = typeof views[number]['value'];
const actionText: Record<string, string> = { pause: '暂停分发', resume: '恢复分发', policy: '变更策略' };
const statusText: Record<string, string> = { applied: '已执行', rejected: '已拒绝', cancelled: '已撤销' };

export function useDispatchOverview(enabled: boolean) {
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/system/dispatch', {
      params: { path: adminPathParams() }, signal,
    })),
    enabled, retry: 1, refetchInterval: 30_000,
  });
}

function PolicyEditor({ policy, disabled, save, close }: {
  policy: Policy; disabled: boolean; save: (next: Policy) => void; close: () => void;
}) {
  const [draft, setDraft] = useState(policy);
  const stale = draft.revision !== policy.revision;
  const changed = draft.mode !== policy.mode || limits.some(({ field }) => draft[field] !== policy[field]);
  const valid = limits.every(({ field, min, max }) => Number.isInteger(draft[field]) && draft[field] >= min && draft[field] <= max);
  return <form className="my-4 space-y-4 border-y border-border py-4" onSubmit={event => {
    event.preventDefault();
    if (valid && changed && !disabled && !stale) save(draft);
  }}>
    <fieldset disabled={disabled || stale} className="min-w-0 space-y-4">
      <legend className="sr-only">节点分发策略</legend>
      <div className="grid gap-2 md:grid-cols-3">
        {modes.map(({ value, label, hint, Icon }) =>
          <label key={value} className={'flex cursor-pointer items-start gap-2 rounded-xl border p-3 ' +
            (draft.mode === value ? 'border-brand bg-brand-soft' : 'border-border hover:bg-subtle/50')}>
            <input className="mt-1 accent-brand" type="radio" name="dispatch-mode" checked={draft.mode === value}
              onChange={() => setDraft({ ...(value === 'notify' ? policy : draft), mode: value })} />
            <span>
              <span className="flex items-center gap-1.5 text-sm font-semibold"><Icon className="size-4 text-brand" />{label}</span>
              <span className="mt-1 block text-xs leading-5 text-secondary">{hint}</span>
            </span>
          </label>)}
      </div>
      {draft.mode !== 'notify' && <div className="grid gap-3 sm:grid-cols-3">
        {limits.map(({ field, label, min, max }) => <label key={field} className="grid min-w-0 gap-2 text-xs text-secondary">
          <span>{label}（{min}–{max}）</span>
          <Input required type="number" step={1} min={min} max={max} value={draft[field] || ''}
            onChange={event => setDraft({ ...draft, [field]: Number(event.target.value) })} />
        </label>)}
      </div>}
    </fieldset>
    <p className="text-xs leading-5 text-secondary">每 5 分钟巡检一次。暂停只影响后续订阅更新，不会断开已有连接，节点仍可上报心跳。
      {draft.mode !== 'notify' && ' 若任一权限组的健康节点数不足，系统将阻止暂停并显示保护原因。'}
    </p>
    {stale && <p role="alert" className="text-sm text-danger">策略已被其他管理员修改，请取消后重新编辑。</p>}
    {!valid && <p role="alert" className="text-sm text-danger">请输入各项范围内的整数。</p>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" size="sm" onClick={close}>取消</Button>
      <Button type="submit" size="sm" disabled={disabled || !valid || !changed || stale}>保存策略</Button>
    </div>
  </form>;
}

export function DispatchPanel({ query, inspect }: {
  query: ReturnType<typeof useDispatchOverview>; inspect: (id: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<View>();
  const { confirm, dialog } = useConfirm();
  const cache = useQueryClient();
  const toast = useToast();
  const refresh = () => cache.invalidateQueries({ queryKey });
  const policyChange = useMutation({
    mutationFn: async (body: Policy) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/system/dispatch/policy', {
      params: { path: adminPathParams() }, body,
    })),
    onSuccess: saved => {
      if (!saved) return toast.error('策略未保存，请核对最新配置');
      setEditing(false);
      toast.success('故障处理策略已保存');
    },
    onSettled: refresh,
  });
  const decision = useMutation({
    mutationFn: async (body: Decision) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/system/dispatch/decision', {
      params: { path: adminPathParams() }, body,
    })),
    onSuccess: (applied, body) => {
      if (!applied) return toast.error('分发状态已变化，操作未执行，请核对最新记录');
      toast.success(body.decision === 'reject' ? '已拒绝申请' :
        body.decision === 'release' ? '已手动解除暂停' : '已批准申请');
    },
    onSettled: refresh,
  });
  const data = query.data;
  if (!data) return query.isError ? <ReadError query={query} /> :
    <p role="status" className="py-2 text-sm text-secondary">正在读取故障处理策略…</p>;
  const { policy, pending, paused, blocked, history } = data;
  const recovering = new Set(pending.filter(item => item.action === 'resume').map(item => item.server_id));
  const mode = modes.find(item => item.value === policy.mode);
  const active = view ?? (pending.length ? 'pending' : paused.length ? 'paused' : blocked.length ? 'blocked' : 'pending');
  const busy = query.isError || policyChange.isPending || decision.isPending;
  const save = (next: Policy) => {
    const name = modes.find(item => item.value === next.mode)?.label;
    const summary = next.mode === 'notify' ? '已暂停节点需手动解除。' :
      '连续异常 ' + next.fail_checks + ' 次、恢复 ' + next.recover_checks + ' 次，每组至少保留 ' + next.min_available + ' 个健康节点。';
    confirm('保存故障处理策略', '将对全部节点启用「' + name + '」。' + summary +
      '保存后将撤销全部待审批申请并重新计数，已暂停节点保持暂停。', () => policyChange.mutateAsync(next));
  };
  const decide = (item: Action, accept: boolean) => {
    const effect = !accept ? '本次申请将被拒绝，当前分发状态不变。' : item.action === 'pause'
      ? '批准后，该节点将从新获取的订阅中移除，已有连接不受影响。'
      : '批准后，该节点将按现有可见性和权限重新参与订阅分发。';
    confirm((accept ? '批准' : '拒绝') + actionText[item.action], item.server_name + ' #' + item.server_id + ' · ' + item.reason + '。' + effect,
      () => decision.mutateAsync({ id: item.id, decision: accept ? 'approve' : 'reject' }));
  };
  const node = (name: string, id?: number | null) => id == null ? name :
    <button type="button" className="text-start font-semibold text-brand hover:underline" onClick={() => inspect(id)}>{name} #{id}</button>;
  const row = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm [overflow-wrap:anywhere]';
  return <section aria-label="故障自动处理" id="dispatch" className="scroll-mt-5">
    {dialog}
    {query.isError && <ReadError query={query} />}
    <Panel title="故障自动处理" tools={<div className="flex items-center gap-3">
      <span className="inline-flex items-center gap-1 text-xs font-medium text-brand"><ShieldCheck size={15} />{mode?.label}</span>
      <Button type="button" size="sm" variant="outline" aria-expanded={editing} disabled={busy} onClick={() => setEditing(!editing)}>
        <SlidersHorizontal />{editing ? '取消编辑' : '配置策略'}
      </Button>
    </div>}>
      {query.isError && <p className="mb-2 text-sm text-danger">当前显示上次读取的策略与记录。刷新成功后才能继续操作。</p>}
      {!editing && <p className="text-xs leading-5 text-secondary">{mode?.hint}
        {policy.mode !== 'notify' && ' 每 5 分钟巡检，连续异常 ' + policy.fail_checks + ' 次触发暂停，连续恢复 ' + policy.recover_checks +
          ' 次触发恢复。每个权限组至少保留 ' + policy.min_available + ' 个健康节点。'}
      </p>}
      {policy.mode === 'notify' && paused.length > 0 && <p className="mt-1 text-xs text-warning">当前策略不会自动恢复已暂停的节点，请在「已暂停」中手动解除。</p>}
      {editing && <PolicyEditor policy={policy} disabled={busy} save={save} close={() => setEditing(false)} />}
      <div role="group" aria-label="处置状态" className="mt-4 flex flex-wrap gap-2">
        {views.map(({ value, label }) => <button key={value} type="button" className="ops-filter inline-flex items-center gap-1.5"
          aria-pressed={active === value} onClick={() => setView(value)}>
          {label}{value !== 'history' && <span className={'tabular-nums ' + (value === 'pending' && pending.length ? 'font-bold text-danger' : '')}>{data[value].length}</span>}
        </button>)}
      </div>
      {active === 'history' && <p className="mt-3 text-xs text-secondary">最近 50 条处置记录</p>}
      {!data[active].length && <p className="pt-4 text-sm text-secondary">{views.find(item => item.value === active)?.empty}</p>}
      <ul key={active} className="mt-1 max-h-96 divide-y divide-border overflow-auto">
        {active === 'pending' && pending.map(item => <li key={item.id} className={row}>
          <div className="min-w-0 flex-1 basis-52">
            <div className="flex flex-wrap items-center gap-2">
              {node(item.server_name, item.server_id)}
              {item.action === 'pause' ? <span className="inline-flex items-center gap-1 text-xs text-warning"><CirclePause size={14} />暂停分发</span>
                : <span className="inline-flex items-center gap-1 text-xs text-success"><CirclePlay size={14} />恢复分发</span>}
            </div>
            <p className="mt-1 text-xs leading-5 text-secondary">{item.reason} · {formatDateTime(item.created_at)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => decide(item, false)}>拒绝</Button>
            <Button type="button" size="sm" disabled={busy} onClick={() => decide(item, true)}><Check />{item.action === 'pause' ? '批准暂停' : '批准恢复'}</Button>
          </div>
        </li>)}
        {active === 'paused' && paused.map(item => <li key={item.id} className={row}>
          <div className="min-w-0 flex-1 basis-52">
            {node(item.server_name, item.server_id)}
            <p className="mt-1 text-xs leading-5 text-secondary">{item.reason} · 暂停于 {formatDateTime(item.created_at)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {recovering.has(item.server_id) &&
              <Button type="button" size="sm" onClick={() => setView('pending')}>查看恢复申请</Button>}
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => confirm('手动解除暂停',
              item.server_name + ' #' + item.server_id + ' 将按原节点设置恢复分发。即使仍异常，本次故障也不会再次自动暂停。此操作会撤销关联审批，手动隐藏或停用的节点不会被启用。',
              () => decision.mutateAsync({ id: item.id, decision: 'release' }))}>手动解除</Button>
          </div>
        </li>)}
        {active === 'blocked' && blocked.map(item => <li key={item.server_id} className={row}>
          {node(item.server_name, item.server_id)}<span className="text-xs text-warning">{item.reason}</span>
        </li>)}
        {active === 'history' && history.map(item => <li key={item.id} className={row}>
          <div className="min-w-0 flex-1 basis-52">
            <span className="font-medium">{actionText[item.action] ?? item.action} · {statusText[item.status] ?? item.status}</span>
            {item.action !== 'policy' && <span className="ms-2">{item.server_name}{item.server_id != null && ' #' + item.server_id}</span>}
            <p className="mt-1 text-xs leading-5 text-secondary">{item.reason}</p>
          </div>
          <span className="text-xs text-secondary">{item.actor_id == null ? '系统' : '管理员 #' + item.actor_id} · {formatDateTime(item.decided_at ?? item.created_at)}</span>
        </li>)}
      </ul>
    </Panel>
  </section>;
}
