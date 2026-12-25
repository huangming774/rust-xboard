import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, unwrapEnvelope, type Schemas } from '@/api/client';
import { Panel, ReadError } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/controls';
import { Select } from '@/components/ui/input';
import { useToast } from '@/providers/toast';

type Cadence = Schemas['DigestCadence'];
const choices = [{ value: 'day', label: '日报' }, { value: 'week', label: '周报' }];
const range = (r: Schemas['OpsDigest']) => r.start_on === r.end_on ? r.start_on : r.start_on + ' 至 ' + r.end_on;

export function OpsDigests() {
  const [cadence, setCadence] = useState<Cadence>('day');
  return (
    <Panel title="运营摘要" tools={<SegmentedControl aria-label="运营摘要周期" items={choices} value={cadence}
      onValueChange={(v) => setCadence(v === 'day' ? 'day' : 'week')} />}>
      <Archive key={cadence} cadence={cadence} />
    </Panel>
  );
}

function Archive({ cadence }: { cadence: Cadence }) {
  const [selected, setSelected] = useState('');
  const cache = useQueryClient();
  const toast = useToast();
  const queryKey = ['admin', 'ai', 'digests', cadence];
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/ai/digests', {
      params: { path: adminPathParams(), query: { cadence } }, signal,
    })),
    refetchInterval: 60_000,
  });
  const generate = useMutation({
    mutationFn: async () => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/digests/generate', {
      params: { path: adminPathParams() }, body: { cadence },
    })),
    onSuccess: async (data) => {
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, data);
      setSelected('');
    },
    onError: () => { void query.refetch(); },
  });
  if (query.isError) return <ReadError query={query} />;
  if (!query.data) return <p role="status" className="text-sm text-secondary">正在读取摘要…</p>;
  const { items, ai_enabled, automatic } = query.data;
  const current = items.find((item) => item.start_on === selected) ?? items[0];
  const now = new Date();
  const offset = cadence === 'day' ? 1 : ((now.getUTCDay() + 6) % 7 + 1);
  const expected = new Date(now.getTime() - offset * 86400000).toISOString().slice(0, 10);
  const missing = !items.length || items[0]?.end_on !== expected;
  const copy = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText([range(current) + ' UTC',current.facts,current.analysis].filter(Boolean).join('\n'));
      toast.success('摘要已复制');
    } catch { toast.error('复制失败，请选中文字复制'); }
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="w-full min-w-0 sm:w-72">
          {items.length > 0 && <Select className="w-full" aria-label="查看历史摘要" value={current?.start_on ?? ''} onChange={(e) => setSelected(e.target.value)}>
            {items.map((d) => <option key={d.start_on} value={d.start_on}>{range(d)}</option>)}
          </Select>}
        </div>
        <div className="flex flex-wrap gap-2">
          {(missing || (current === items[0] && !current?.analysis && ai_enabled)) && (
            <Button type="button" size="sm" variant="outline" loading={generate.isPending} onClick={() => generate.mutate()}>
              <Sparkles />{ai_enabled ? '生成最新 AI 解读' : '生成最新摘要'}
            </Button>
          )}
          {current && <Button type="button" size="sm" variant="outline" onClick={() => void copy()}><Copy />复制摘要</Button>}
        </div>
      </div>
      {current ? (
        <div className="space-y-3 text-sm leading-6">
          <p className="whitespace-pre-line tabular-nums">{current.facts}</p>
          {current.analysis && (
            <div className="border-s-2 border-brand ps-3">
              <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-brand"><Sparkles className="size-4" />AI 运营解读</p>
              <p className="whitespace-pre-line break-words">{current.analysis}</p>
            </div>
          )}
        </div>
      ) : <p className="text-sm text-secondary">暂无摘要，等待下一次定时生成或手动生成。</p>}
      {generate.error && <p className="mt-2 text-sm text-danger" role="alert">{generate.error.message}</p>}
      <p className="mt-3 text-xs leading-5 text-secondary">
        按 UTC 汇总{cadence === 'day' ? '前一个完整自然日' : '上周一至周日'}，与上方日期筛选独立。可查看最近 30 期。
        {ai_enabled ? (automatic ? '已开启自动 AI 解读。' : '可按需调用默认模型解读汇总数据。') : '当前使用本地数据摘要。'}
      </p>
    </>
  );
}
