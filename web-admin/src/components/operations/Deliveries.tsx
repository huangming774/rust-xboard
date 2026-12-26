import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { ReadError } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/useConfirm';
import { useToast } from '@/providers/toast';

const channels = [
  { key: 'telegram', label: 'Telegram', target: '已绑定的管理员', hint: '请设置机器人令牌并绑定管理员' },
  { key: 'email', label: '邮件', target: '运维收件人', hint: '请配置 SMTP 和 OPS_ALERT_EMAIL' },
  { key: 'webhook', label: 'Webhook', target: '运维回调地址', hint: '请配置 OPS_ALERT_WEBHOOK_URL' },
] as const;
type Channel = typeof channels[number];
export type Channels = Record<Channel['key'], boolean>;
type Row = Schemas['AlertDelivery'];
const status: Record<string, string> = {
  skipped: '未配置', queued: '已入队', sending: '发送中', sent: '已发送',
  retry_wait: '等待自动重试', failed: '发送失败', partial: '部分成功',
};
const active = (row: Row) => ['queued', 'sending', 'retry_wait'].includes(row.status);
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });

function Receipt({ row, paused }: { row: Row; paused: boolean }) {
  const tone = row.status === 'sent' ? 'text-success' : row.status === 'failed' ? 'text-danger'
    : row.status === 'partial' ? 'text-warning' : active(row) ? 'text-brand' : 'text-secondary';
  return <div className="min-w-0 space-y-1 text-xs leading-5 text-secondary">
    <div className="flex flex-wrap items-baseline gap-x-3">
      <strong className={tone}>{paused && active(row) ? '等待处理' : status[row.status]}</strong>
      {row.event === 'test' && <span>测试 #{row.id}</span>}
      {row.status !== 'skipped' && <span>已尝试 {row.attempts} 次</span>}
      {row.success_count != null && <span>成功 {row.success_count} / {row.target_count}</span>}
    </div>
    {row.status !== 'skipped' && <div className="flex flex-wrap gap-x-4 tabular-nums">
      <span>入队 {time(row.created_at)}</span>
      {row.last_attempt_at && <span>尝试 {time(row.last_attempt_at)}</span>}
      {row.sent_at && <span>发送 {time(row.sent_at)}</span>}
      {row.status === 'retry_wait' && row.next_attempt_at && <span>下次重试 {time(row.next_attempt_at)}</span>}
    </div>}
    {row.error_message && <p className={row.status === 'failed' ? 'text-danger' : 'text-warning'}>{row.error_message}</p>}
  </div>;
}

// randomUUID is only available on secure origins. Support private HTTP installations too.
function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  return [...bytes].map((v, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + v.toString(16).padStart(2, '0')).join('');
}

export function Deliveries({ settings, incident }: { settings: Channels; incident?: Schemas['Incident'] }) {
  const toast = useToast();
  const cache = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const [deadline, setDeadline] = useState(() => Date.now() + 60_000);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    setPaused(false);
    const timer = window.setTimeout(() => setPaused(true), Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [deadline]);
  const id = incident?.id;
  const records = useQuery({
    queryKey: ['admin', 'deliveries', id ?? 'tests'],
    queryFn: async ({ signal }) => id == null
      ? unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/system/alerts/tests', {
          params: { path: adminPathParams() }, signal,
        }))
      : unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/system/incidents/{id}/deliveries', {
          params: { path: { ...adminPathParams(), id } }, signal,
        })),
    retry: 1,
    refetchInterval: (q) => !paused && q.state.data?.some(active) ? 3000 : false,
  });
  const refresh = () => {
    setDeadline(Date.now() + 60_000);
    void records.refetch();
  };
  function dispatch(channel: Channel, row?: Row) {
    const request_id = requestId();
    confirm((row ? '重试通知 · ' : '发送测试通知 · ') + channel.label,
      '将向' + channel.target + '发送真实' + (row ? '通知，仅重试此渠道。已收到消息的接收方可能再次收到。' : '测试消息。每个渠道每分钟可测试一次。'),
      async () => {
        if (row) {
          unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/system/alerts/deliveries/{id}/retry', {
            params: { path: { ...adminPathParams(), id: row.id } }, body: { request_id },
          }));
        } else {
          unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/system/alerts/test', {
            params: { path: adminPathParams() }, body: { channel: channel.key, request_id },
          }));
        }
        toast.success(channel.label + ' 通知已入队');
        refresh();
        void cache.invalidateQueries({ queryKey: ['admin', 'operations'] });
      });
  }
  return <div className="space-y-4">
    {dialog}
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs leading-5 text-secondary">{incident ? '按故障事件分组。' : '显示各渠道最近一次测试。'}已发送表示服务商已接受请求。</p>
      <Button type="button" size="sm" variant="outline" loading={records.isFetching} onClick={refresh}><RefreshCw />刷新</Button>
    </div>
    {records.isError && <ReadError query={records} />}
    {records.isPending && <p role="status" className="text-sm text-secondary">正在读取投递记录…</p>}
    {records.data && (incident ? ['opened', 'recovered'] : ['test']).map((event) => {
      const entries = records.data.filter((r) => r.event === event);
      const empty = event === 'recovered' && !entries.length && incident?.resolution !== '已恢复'
        ? incident?.closed_at ? '故障因' + incident.resolution + '结束，未发恢复通知。' : '故障尚未恢复。'
        : incident && !entries.length ? '此事件没有历史投递记录。' : null;
      return <section key={event}>
        {incident && <h3 className="mb-2 text-sm font-semibold">{event === 'opened' ? '异常通知' : '恢复通知'}</h3>}
        {empty ? <p className="py-2 text-sm text-secondary">{empty}</p> :
          <div className="divide-y divide-border rounded-xl border border-border px-4">
            {channels.map((channel) => {
              const row = entries.find((r) => r.channel === channel.key);
              const enabled = settings[channel.key];
              return <div key={channel.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="w-20 text-sm font-semibold">{channel.label}
                  {!incident && <p className={'mt-1 text-xs font-normal ' + (enabled ? 'text-success' : 'text-secondary')}>{enabled ? '已配置' : '未配置'}</p>}
                </div>
                <div className="min-w-0 flex-[1_1_13rem] text-xs text-secondary">
                  {row ? <Receipt row={row} paused={paused} /> : incident ? '无历史记录' : '暂无测试记录'}
                  {!enabled && (!incident || row?.retryable) && <p className="mt-1 break-words">{channel.hint}</p>}
                </div>
                {row?.retryable && <Button type="button" variant="outline" size="sm" disabled={!enabled}
                  onClick={() => dispatch(channel, row)}>重试 {channel.label}</Button>}
                {!incident && <Button type="button" variant="outline" size="sm" disabled={!enabled || !!row && active(row)}
                  onClick={() => dispatch(channel)}><Send />发送测试通知</Button>}
              </div>;
            })}
          </div>}
      </section>;
    })}
  </div>;
}
