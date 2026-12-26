import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Glass } from 'glisse';
import { RefreshCw, Save, TestTube2 } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { RagDebugger } from '@/components/RagDebugger';
import { Button } from '@/components/ui/button';
import { Progress, Switch } from '@/components/ui/controls';
import { Input, Select } from '@/components/ui/input';
import { useToast } from '@/providers/toast';

type Settings = Schemas['RagSettings'];
type Props = { providers: Schemas['AiProviderDto'][]; aiEnabled: boolean };
const key = ['admin', 'ai', 'rag'] as const;

export function RagSettingsPanel({ providers, aiEnabled }: Props) {
  const client = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [probe, setProbe] = useState<Schemas['RagProbe'] | null>(null);
  const status = useQuery({
    queryKey: key,
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/ai/rag', {
      params: { path: adminPathParams() },
    })),
    refetchInterval: (query) => query.state.data?.config.enabled && aiEnabled ? 15000 : false,
  });
  const onError = (error: Error) => toast.error(error.message);
  const save = useMutation({
    mutationFn: async (body: Settings) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/rag/save', {
      params: { path: adminPathParams() }, body,
    })),
    onSuccess: (data) => {
      client.setQueryData(key, data);
      setDraft(null);
      setProbe(null);
      toast.success('知识库检索设置已保存');
    },
    onError,
  });
  const test = useMutation({
    mutationFn: async (body: Settings) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/rag/test', {
      params: { path: adminPathParams() }, body,
    })),
    onSuccess: (data) => setProbe(data),
    onError,
  });
  const rebuild = useMutation({
    mutationFn: async () => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/rag/rebuild', {
      params: { path: adminPathParams() },
    })),
    onSuccess: (data) => {
      client.setQueryData(key, data);
      toast.success('已安排重建，完成前可继续使用关键词检索');
    },
    onError,
  });
  const data = status.data;
  if (!data) {
    return <Glass variant="regular" className="rounded-2xl p-5 text-sm">
      {status.isError ? <div role="alert" className="flex flex-wrap items-center gap-3">
        无法读取知识库设置。{status.error.message}
        <Button variant="outline" size="sm" onClick={() => void status.refetch()}>重新加载</Button>
      </div> : '正在读取知识库设置…'}
    </Glass>;
  }
  const form = draft ?? data.config;
  const change = (values: Partial<Settings>) => {
    setProbe(null);
    setDraft({ ...form, ...values });
  };
  const busy = test.isPending || save.isPending || rebuild.isPending;
  const selected = providers.find((p) => p.id === form.provider_id);
  const testable = !!(selected?.enabled && selected.has_key && form.model.trim());
  const pending = Math.max(0, data.published - data.indexed - data.failed);
  const switching = data.config.enabled && (!form.enabled || form.provider_id !== data.config.provider_id
    || form.model.trim() !== data.config.model);
  const exhausted = data.used_tokens >= data.config.daily_token_quota;
  return (
    <Glass variant="regular" className="rounded-2xl p-5" aria-labelledby="rag-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="rag-title" className="text-sm font-semibold">知识库混合检索</h2>
          <RagDebugger dirty={!!draft} />
        </div>
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
          <Switch aria-label="启用混合检索" checked={form.enabled} disabled={busy || (!data.available && !form.enabled)}
            onCheckedChange={(enabled) => change({ enabled })} />
          启用混合检索
        </label>
      </div>
      <p className="mt-1 max-w-3xl text-xs leading-5 text-secondary">
        将已发布教程的公开内容、过滤后的提问和工单摘要发送给所选供应商生成向量。模型不可用或额度不足时，助手仍可按关键词检索。
      </p>
      {!data.available && <p className="mt-3 text-sm text-warning" role="alert">
        数据库尚未准备好。请启用 pgvector 并初始化索引表，再开启混合检索。
      </p>}
      <div className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,0.52fr)]">
        <form className="min-w-0" onSubmit={(event) => {
          event.preventDefault();
          if (switching && !window.confirm('保存后将清除旧向量。启用新模型时会重新处理已发布教程并消耗额度。继续保存吗？')) return;
          save.mutate({ ...form, model: form.model.trim() });
        }}>
          <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="min-w-0 space-y-1.5 text-xs font-medium text-secondary">
              Embedding 供应商
              <Select aria-label="Embedding 供应商" value={String(form.provider_id ?? '')}
                placeholder="请选择供应商" onChange={(event) => change({ provider_id: Number(event.target.value) || null })}>
                {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.enabled || !p.has_key}>
                  {p.name}{!p.enabled ? '（已停用）' : !p.has_key ? '（缺少密钥）' : ''}
                </option>)}
              </Select>
            </label>
            <label className="min-w-0 space-y-1.5 text-xs font-medium text-secondary">
              Embedding 模型
              <Input required={form.enabled} value={form.model} maxLength={160} placeholder="例如 text-embedding-3-small"
                onChange={(event) => change({ model: event.target.value })} />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-secondary">
              最低余弦相似度（0～1）
              <Input required type="number" min={0} max={1} step="any" value={form.min_similarity}
                onChange={(event) => change({ min_similarity: Number(event.target.value) })} />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-secondary">
              向量每日 Token 额度
              <Input required type="number" min={1} max={1_000_000_000} step={1} value={form.daily_token_quota}
                onChange={(event) => change({ daily_token_quota: Number(event.target.value) })} />
            </label>
          </fieldset>
          <p className="mt-3 text-xs leading-5 text-secondary">
            {providers.some((p) => p.enabled && p.has_key)
              ? '复用下方供应商的地址和密钥，需支持 /embeddings。首次启用或切换模型后自动建立索引。'
              : '请先在下方添加支持 /embeddings 的供应商，填写密钥并启用。'}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button type="submit" loading={save.isPending} disabled={busy || (form.enabled && (!testable || !data.available))}>
              <Save className="h-4 w-4" />保存检索设置
            </Button>
            <Button type="button" variant="outline" loading={test.isPending} disabled={busy || !testable}
              onClick={() => { setProbe(null); test.mutate(form); }}>
              <TestTube2 className="h-4 w-4" />测试向量模型
            </Button>
            {probe && <span role="status" className="text-xs text-success">连接成功，{probe.dimensions} 维，{probe.latency_ms} ms</span>}
          </div>
        </form>
        <section aria-label="知识库索引" className="min-w-0 border-t border-border pt-4 xl:border-s xl:border-t-0 xl:ps-6 xl:pt-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">教程索引</h3>
            <Button size="sm" type="button" variant="ghost" disabled={status.isFetching || busy}
              onClick={() => void status.refetch()}><RefreshCw className="h-3.5 w-3.5" />刷新</Button>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 text-xs text-secondary">
            <span>已处理 <strong className="text-lg text-foreground tabular-nums">{data.indexed}</strong> / {data.published} 篇</span>
            <span>{data.chunks} 个片段{data.dimensions > 0 && ` · ${data.dimensions} 维`}</span>
          </div>
          <Progress aria-label="已处理教程比例" className="mt-2" value={data.published ? data.indexed / data.published * 100 : 0} />
          <div className="mt-3 space-y-1 text-xs leading-5 text-secondary" aria-live="polite">
            <p>{!data.config.enabled ? '当前仅使用关键词检索。' : !aiEnabled ? '已暂停。请在全局设置中启用 AI 助手。'
              : !data.published ? '发布第一篇教程后将自动建立索引。'
              : exhausted ? '今日向量额度已用完，已切换到关键词检索。'
              : pending ? `还有 ${pending} 篇待处理，后台每分钟检查一次。`
              : data.failed ? '部分教程正在等待重试。' : '已处理所有已发布教程。'}</p>
            {data.failed > 0 && <p className="text-danger">{data.failed} 篇失败。{data.last_error}</p>}
            <p className="tabular-nums">今日预估用量 {data.used_tokens.toLocaleString()} / {data.config.daily_token_quota.toLocaleString()} Token</p>
            {status.isError && <p className="text-danger">刷新失败，显示上次获取的进度。</p>}
          </div>
          <Button variant="outline" size="sm" type="button" className="mt-4" loading={rebuild.isPending}
            disabled={busy || !data.available || !data.config.enabled || !!draft || !data.published}
            onClick={() => {
              if (window.confirm('重新处理所有已发布教程会消耗向量额度。重建期间将使用关键词和已完成的索引，继续吗？')) rebuild.mutate();
            }}>重建全部索引</Button>
        </section>
      </div>
    </Glass>
  );
}
