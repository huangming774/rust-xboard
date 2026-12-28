import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { Metric, Panel, ReadError, Table } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/controls';
import { Input, Select } from '@/components/ui/input';
import { useConfirm } from '@/components/ui/useConfirm';
import { centsToYuanString, formatCents, parseYuanToCents } from '@/lib/format';
import { useCurrency } from '@/lib/useCurrency';
import { useToast } from '@/providers/toast';

type Config = Schemas['MemberConfig'];
type TierDraft = Omit<Schemas['MemberTier'], 'min_spend'> & { min_spend_yuan: string; key: string };
type PrizeDraft = Schemas['CheckinPrize'] & { key: string };

const ICONS = [
  { value: 'seed', label: '🌱 萌芽' },
  { value: 'leaf', label: '🍃 新叶' },
  { value: 'star', label: '⭐ 星辰' },
  { value: 'crown', label: '👑 王冠' },
  { value: 'gem', label: '💎 钻石' },
  { value: 'rocket', label: '🚀 火箭' },
  { value: 'flame', label: '🔥 火焰' },
  { value: 'trophy', label: '🏆 奖杯' },
];
const SLICE_COLORS = ['#ff6b6b', '#ffb347', '#ffd93d', '#6bcb77', '#4d96ff', '#9b5de5', '#f15bb5', '#00bbf9'];
const OFFSETS = Array.from({ length: 27 }, (_, i) => i - 12).map((h) => ({
  value: String(h),
  label: `UTC${h >= 0 ? '+' : ''}${h}`,
}));

let seq = 0;
const nextKey = () => `k${++seq}`;

function toDraft(cfg: Config) {
  return {
    enabled: cfg.enabled,
    utcOffset: cfg.utc_offset,
    tiers: cfg.tiers.map<TierDraft>((t) => ({ ...t, min_spend_yuan: centsToYuanString(t.min_spend), key: nextKey() })),
    prizes: cfg.prizes.map<PrizeDraft>((p) => ({ ...p, key: nextKey() })),
  };
}

function int(v: string, fallback = 0) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function Donut({ prizes }: { prizes: PrizeDraft[] }) {
  const total = prizes.reduce((s, p) => s + Math.max(0, p.weight), 0) || 1;
  let acc = 0;
  const stops = prizes.map((p, i) => {
    const from = (acc / total) * 360;
    acc += Math.max(0, p.weight);
    const to = (acc / total) * 360;
    return `${SLICE_COLORS[i % SLICE_COLORS.length]} ${from}deg ${to}deg`;
  });
  return (
    <div
      aria-hidden="true"
      className="h-28 w-28 shrink-0 rounded-full shadow-inner"
      style={{
        background: `conic-gradient(${stops.join(', ')})`,
        mask: 'radial-gradient(circle, transparent 38%, #000 39%)',
        WebkitMask: 'radial-gradient(circle, transparent 38%, #000 39%)',
      }}
    />
  );
}

export function MembershipPage() {
  const symbol = useCurrency();
  const toast = useToast();
  const cache = useQueryClient();
  const { confirm, dialog } = useConfirm();

  const config = useQuery({
    queryKey: ['admin', 'member', 'config'],
    queryFn: async () =>
      unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/member/config', { params: { path: adminPathParams() } })),
  });
  const stats = useQuery({
    queryKey: ['admin', 'member', 'stats'],
    queryFn: async () =>
      unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/member/stats', { params: { path: adminPathParams() } })),
  });
  const board = useQuery({
    queryKey: ['admin', 'member', 'leaderboard'],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.GET('/api/v2/{secure_path}/member/leaderboard', { params: { path: adminPathParams() } }),
      ),
  });

  const [draft, setDraft] = useState<ReturnType<typeof toDraft> | null>(null);
  useEffect(() => {
    if (config.data && !draft) setDraft(toDraft(config.data));
  }, [config.data, draft]);

  const save = useMutation({
    mutationFn: async (body: Config) =>
      unwrapEnvelope(
        await apiClient.POST('/api/v2/{secure_path}/member/config/save', {
          params: { path: adminPathParams() },
          body,
        }),
      ),
    onSuccess: (saved) => {
      setDraft(toDraft(saved));
      cache.setQueryData(['admin', 'member', 'config'], saved);
      void cache.invalidateQueries({ queryKey: ['admin', 'member', 'stats'] });
      toast.success('会员体系配置已保存');
    },
  });

  const totalWeight = useMemo(
    () => (draft?.prizes ?? []).reduce((s, p) => s + Math.max(0, p.weight), 0),
    [draft?.prizes],
  );

  if (config.isError && !config.data) return <ReadError query={config} />;
  if (!draft) return <p className="text-sm text-secondary">加载中…</p>;

  const patchTier = (key: string, patch: Partial<TierDraft>) =>
    setDraft({ ...draft, tiers: draft.tiers.map((t) => (t.key === key ? { ...t, ...patch } : t)) });
  const patchPrize = (key: string, patch: Partial<PrizeDraft>) =>
    setDraft({ ...draft, prizes: draft.prizes.map((p) => (p.key === key ? { ...p, ...patch } : p)) });

  const build = (): Config | string => {
    const tiers: Schemas['MemberTier'][] = [];
    for (const t of draft.tiers) {
      const cents = parseYuanToCents(t.min_spend_yuan || '0');
      if (cents === null || cents < 0) return `等级「${t.name || '未命名'}」的消费门槛无效`;
      const { key: _k, min_spend_yuan: _m, ...rest } = t;
      tiers.push({ ...rest, min_spend: cents });
    }
    tiers.sort((a, b) => a.min_spend - b.min_spend);
    return {
      enabled: draft.enabled,
      utc_offset: draft.utcOffset,
      tiers,
      prizes: draft.prizes.map(({ key: _k, ...p }) => p),
    };
  };

  const onSave = () => {
    const body = build();
    if (typeof body === 'string') {
      toast.error(body);
      return;
    }
    const summary = body.tiers
      .map((t) => `${t.name} ≥ ${formatCents(t.min_spend, symbol)}（${t.discount_pct}% 折扣，续费 +${t.renewal_bonus_gb} GB）`)
      .join('；');
    confirm(
      body.enabled ? '保存并启用会员体系' : '保存会员体系（保持关闭）',
      `${summary}。保存后新下单立即按新等级计价；已下单的订单沿用下单时的等级快照。`,
      () => save.mutateAsync(body),
    );
  };

  const tierName = (id: number | null | undefined) =>
    id ? (config.data?.tiers.find((t) => t.id === id)?.name ?? `#${id}`) : '未匹配等级';
  const distTotal = (stats.data?.distribution ?? []).reduce((s, d) => s + d.users, 0);

  return (
    <div className="min-w-0 space-y-5">
      {dialog}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">会员等级与签到</h1>
          <p className="mt-1 text-sm text-secondary">
            按近 12 个月实付金额滚动定级，等级折扣在优惠券与用户专属折扣之后叠加；签到积分仅用于排行展示。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch
              aria-label="启用会员体系"
              checked={draft.enabled}
              onCheckedChange={(checked: boolean) => setDraft({ ...draft, enabled: checked })}
            />
            {draft.enabled ? '已启用' : '未启用'}
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            icon={<RotateCcw />}
            disabled={!config.data}
            onClick={() => config.data && setDraft(toDraft(config.data))}
          >
            还原
          </Button>
          <Button type="button" size="sm" icon={<Save />} loading={save.isPending} onClick={onSave}>
            保存配置
          </Button>
        </div>
      </header>

      <Panel title="运营概况">
        {stats.isError && !stats.data ? (
          <ReadError query={stats} />
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="今日签到" value={stats.data?.checkins_today ?? '—'} hint="按签到时区计算的自然日" />
            <Metric label="近 7 天签到" value={stats.data?.checkins_7d ?? '—'} hint="人次" />
            <Metric
              label="近 30 天续费赠送"
              value={stats.data ? `${stats.data.renewal_bonus_gb_30d} GB` : '—'}
              hint="已开通续费订单发放的额外流量"
            />
            <Metric
              label="近 30 天等级折扣"
              value={stats.data ? formatCents(stats.data.tier_discount_30d, symbol) : '—'}
              hint="已支付订单中等级折扣让利金额"
            />
          </div>
        )}
        {distTotal > 0 && (
          <div className="mt-5 space-y-2">
            <p className="text-xs font-medium text-secondary">付费用户等级分布（近 12 个月有消费）</p>
            <div className="flex h-3 overflow-hidden rounded-full">
              {stats.data!.distribution.map((d) => {
                const tier = config.data?.tiers.find((t) => t.id === d.tier_id);
                return (
                  <span
                    key={String(d.tier_id)}
                    title={`${tierName(d.tier_id)} ${d.users}`}
                    style={{ width: `${(d.users / distTotal) * 100}%`, background: tier?.color ?? '#94a3b8' }}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary">
              {stats.data!.distribution.map((d) => (
                <span key={String(d.tier_id)}>
                  {tierName(d.tier_id)} · {d.users} 人
                </span>
              ))}
            </div>
          </div>
        )}
      </Panel>

      <Panel
        title="会员等级"
        tools={
          <Button
            type="button"
            size="sm"
            variant="outline"
            icon={<Plus />}
            disabled={draft.tiers.length >= 10}
            onClick={() =>
              setDraft({
                ...draft,
                tiers: [
                  ...draft.tiers,
                  {
                    id: 0,
                    key: nextKey(),
                    name: '新等级',
                    min_spend_yuan: '',
                    discount_pct: 0,
                    renewal_bonus_gb: 0,
                    color: '#4d96ff',
                    icon: 'rocket',
                    perks: '',
                  },
                ],
              })
            }
          >
            添加等级
          </Button>
        }
      >
        <div className="space-y-3">
          {draft.tiers.map((t) => (
            <div
              key={t.key}
              className="space-y-3 rounded-xl border border-border/70 p-3.5"
              style={{ boxShadow: `inset 4px 0 0 ${t.color}` }}
            >
              <div className="grid items-end gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-[auto_minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.75fr)_minmax(0,0.85fr)_auto]">
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  颜色
                  <input
                    type="color"
                    aria-label={`${t.name} 颜色`}
                    value={t.color}
                    onChange={(e) => patchTier(t.key, { color: e.target.value })}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-border bg-transparent"
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  名称
                  <Input size="sm" className="w-full min-w-0" value={t.name} maxLength={32} onValueChange={(v: string) => patchTier(t.key, { name: v })} />
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  年消费门槛（{symbol}）
                  <Input
                    size="sm"
                    className="w-full min-w-0"
                    inputMode="decimal"
                    value={t.min_spend_yuan}
                    placeholder="0"
                    onValueChange={(v: string) => patchTier(t.key, { min_spend_yuan: v })}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  折扣 %
                  <Input
                    size="sm"
                    className="w-full min-w-0"
                    inputMode="numeric"
                    value={t.discount_pct}
                    onValueChange={(v: string) => patchTier(t.key, { discount_pct: Math.min(50, Math.max(0, int(v))) })}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  续费赠送 GB
                  <Input
                    size="sm"
                    className="w-full min-w-0"
                    inputMode="numeric"
                    value={t.renewal_bonus_gb}
                    onValueChange={(v: string) => patchTier(t.key, { renewal_bonus_gb: Math.max(0, int(v)) })}
                  />
                </label>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`删除 ${t.name}`}
                    disabled={draft.tiers.length <= 1}
                    onClick={() => setDraft({ ...draft, tiers: draft.tiers.filter((x) => x.key !== t.key) })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </div>
              <div className="grid items-end gap-3 grid-cols-1 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  图标
                  <Select
                    aria-label={`${t.name} 图标`}
                    size="sm"
                    className="w-full min-w-0"
                    items={ICONS}
                    value={t.icon}
                    onValueChange={(v: string | null) => v && patchTier(t.key, { icon: v })}
                  />
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-secondary">
                  权益文案
                  <Input size="sm" className="w-full min-w-0" value={t.perks} maxLength={255} onValueChange={(v: string) => patchTier(t.key, { perks: v })} />
                </label>
              </div>
            </div>
          ))}
          <p className="text-xs text-secondary">
            至少保留一个门槛为 0 的入门等级。等级只看近 365 天已支付订单（含余额抵扣），老订单滑出窗口后可能降级；删除等级不影响已下单订单的快照。
          </p>
        </div>
      </Panel>

      <Panel
        title="签到奖池"
        tools={
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-32">
              <Select
                aria-label="签到时区"
                size="sm"
                items={OFFSETS}
                value={String(draft.utcOffset)}
                onValueChange={(v: string | null) => v && setDraft({ ...draft, utcOffset: int(v, 8) })}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              icon={<Plus />}
              disabled={draft.prizes.length >= 12}
              onClick={() =>
                setDraft({ ...draft, prizes: [...draft.prizes, { key: nextKey(), label: '惊喜', points: 10, weight: 10 }] })
              }
            >
              添加奖项
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-5 lg:flex-row">
          <div className="flex items-center gap-4 lg:flex-col lg:items-start">
            <Donut prizes={draft.prizes} />
            <p className="max-w-56 text-xs leading-5 text-secondary">
              用户每天抽一次，结果由服务端按权重随机决定；转盘和刮刮乐只是展示方式。
            </p>
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div
              aria-hidden="true"
              className="grid grid-cols-[0.75rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_3.75rem_2rem] items-center gap-2 px-0.5 text-xs font-medium text-secondary"
            >
              <span />
              <span>奖项名称</span>
              <span>积分</span>
              <span>权重</span>
              <span className="text-end">概率</span>
              <span />
            </div>
            {draft.prizes.map((p, i) => (
              <div
                key={p.key}
                className="grid grid-cols-[0.75rem_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_3.75rem_2rem] items-center gap-2"
              >
                <span
                  aria-hidden="true"
                  className="h-3 w-3 rounded-full"
                  style={{ background: SLICE_COLORS[i % SLICE_COLORS.length] }}
                />
                <Input size="sm" className="w-full min-w-0" aria-label="奖项名称" maxLength={16} value={p.label} onValueChange={(v: string) => patchPrize(p.key, { label: v })} />
                <Input
                  size="sm"
                  className="w-full min-w-0"
                  aria-label="积分"
                  inputMode="numeric"
                  value={p.points}
                  onValueChange={(v: string) => patchPrize(p.key, { points: Math.min(10000, Math.max(0, int(v))) })}
                />
                <Input
                  size="sm"
                  className="w-full min-w-0"
                  aria-label="权重"
                  inputMode="numeric"
                  value={p.weight}
                  onValueChange={(v: string) => patchPrize(p.key, { weight: Math.min(10000, Math.max(1, int(v, 1))) })}
                />
                <span className="text-end text-xs tabular-nums text-secondary">
                  {totalWeight ? ((Math.max(0, p.weight) / totalWeight) * 100).toFixed(1) : '0'}%
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`删除 ${p.label}`}
                  disabled={draft.prizes.length <= 2}
                  onClick={() => setDraft({ ...draft, prizes: draft.prizes.filter((x) => x.key !== p.key) })}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <p className="text-xs text-secondary">
              期望每日积分 ≈{' '}
              {totalWeight
                ? (draft.prizes.reduce((s, p) => s + p.points * Math.max(0, p.weight), 0) / totalWeight).toFixed(1)
                : 0}
            </p>
          </div>
        </div>
      </Panel>

      <Panel title="积分排行榜（前 50）">
        {board.isError && !board.data ? (
          <ReadError query={board} />
        ) : (
          <Table
            headings={['排名', '用户', '等级', '最长连签', '积分']}
            empty={board.data && board.data.entries.length === 0 ? '还没有用户签到' : undefined}
          >
            {(board.data?.entries ?? []).map((e) => (
              <tr key={`${e.rank}-${e.name}`}>
                <td>{e.rank}</td>
                <td>{e.name}</td>
                <td>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: e.tier_color ?? '#94a3b8' }} />
                    {e.tier_name ?? '—'}
                  </span>
                </td>
                <td>{e.best_streak} 天</td>
                <td className="font-semibold">{e.points}</td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}
