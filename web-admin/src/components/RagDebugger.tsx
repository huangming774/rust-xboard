import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/controls';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Select, Textarea } from '@/components/ui/input';

const languages = [
  ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['en-US', 'English'], ['ja-JP', '日本語'],
  ['ru-RU', 'Русский'], ['fr-FR', 'Français'], ['es-ES', 'Español'], ['ar-SA', 'العربية'],
];
const devices = ['iOS', 'Android', 'Windows', 'macOS', 'Linux', 'Router'];
const fallback: Record<string, string> = {
  disabled: 'AI 助手或混合检索未启用', index_empty: '暂无可用的向量索引',
  empty_input: '过滤后没有可发送的内容', config_changed: '检索设置或索引已变更，请重新运行',
  quota_exhausted: '今日向量额度不足', busy: '向量服务并发已满', timeout: '向量模型请求超时',
  invalid_vector: '向量格式或维度无效', provider_error: '向量供应商调用失败', search_failed: '向量查询失败',
};
type Mode = Schemas['RetrievalMode'];

function Result({ data }: { data: Schemas['RagDebugResult'] }) {
  const hybrid = data.actual_mode === 'hybrid';
  const reason = data.fallback_reason;
  return <div className="space-y-4 border-t border-border pt-4 text-sm">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary">
      <strong className="text-sm text-foreground">{hybrid ? '混合检索' : reason ? '已回退到关键词检索' : '关键词检索'}</strong>
      <span>{data.elapsed_ms} ms</span>
      <span>向量用量约 {data.embedding_tokens_estimated} Token</span>
      <span>{data.candidates.length} 篇候选 · 选中 {data.hits.length} 篇</span>
    </div>
    {reason && <p className="text-warning">{fallback[reason] ?? '向量检索暂不可用'}</p>}
    {hybrid && !data.candidates.some((c) => c.vector_rank != null) && <p className="text-secondary">向量无命中</p>}
    {!data.hits.length ? <p className="rounded-xl bg-subtle p-4 text-center text-secondary">未找到公开教程</p> : <>
      <section className="space-y-2">
        <h3 className="font-semibold">入选片段</h3>
        <p className="text-xs text-secondary">实际回复还会按上下文预算裁剪这些候选片段。</p>
        {data.hits.map((hit, i) => <article key={hit.id} className="rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="min-w-0 break-words font-semibold">{i + 1}. {hit.title}</h4>
            <span className="text-xs text-brand">#{hit.id} · {hit.source === 'vector' ? '向量片段' : '关键词片段'}</span>
          </div>
          <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-secondary">{hit.excerpt}</p>
        </article>)}
      </section>
      <section>
        <h3 className="mb-2 font-semibold">候选排名</h3>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[34rem] text-right text-xs tabular-nums">
            <thead className="bg-subtle text-secondary"><tr>
              <th className="p-3 text-left">教程</th>
              {['关键词排名', '向量排名', '相似度', '融合分数'].map((title) => <th key={title} className="whitespace-nowrap p-2">{title}</th>)}
            </tr></thead>
            <tbody>{data.candidates.map((c) => <tr key={c.id} className="border-t border-border">
              <td className="max-w-60 break-words p-3 text-left">
                {c.selected && <span className="me-2 text-success">入选</span>}#{c.id} {c.title}
              </td>
              <td className="p-2">{c.keyword_rank ?? '—'}</td><td className="p-2">{c.vector_rank ?? '—'}</td>
              <td className="p-2">{c.similarity?.toFixed(4) ?? '—'}</td>
              <td className="p-2 font-medium">{c.score.toFixed(6)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="mt-2 text-xs leading-5 text-secondary">每路最多 12 篇，按 1 / (60 + 排名) 累加。横线表示该路未命中。</p>
      </section>
    </>}
  </div>;
}

function DebugForm({ dirty }: { dirty: boolean }) {
  const [question, setQuestion] = useState('');
  const [language, setLanguage] = useState('zh-CN');
  const [device, setDevice] = useState('auto');
  const [mode, setMode] = useState<Mode>('hybrid');
  const client = useQueryClient();
  const debug = useMutation({
    mutationFn: async (body: Schemas['RagDebugRequest']) => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/rag/debug', {
      params: { path: adminPathParams() }, body,
    })),
    retry: false,
    gcTime: 0,
    onSettled: () => { void client.invalidateQueries({ queryKey: ['admin', 'ai', 'rag'] }); },
  });
  const busy = debug.isPending;
  return <div className="max-h-[74dvh] space-y-4 overflow-y-auto px-1 pb-2">
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (!busy && question.trim()) debug.mutate({ question: question.trim(), language, device: device === 'auto' ? null : device, mode });
    }}>
      {dirty && <p className="text-xs text-warning">本次使用已保存的设置，当前修改尚未生效。</p>}
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="min-w-0 space-y-1 text-xs text-secondary">教程语言
          <Select aria-label="教程语言" disabled={busy} value={language} onChange={(e) => { setLanguage(e.target.value); debug.reset(); }}>
            {languages.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </label>
        <label className="min-w-0 space-y-1 text-xs text-secondary">设备类型
          <Select aria-label="设备类型" disabled={busy} value={device} onChange={(e) => { setDevice(e.target.value); debug.reset(); }}>
            <option value="auto">自动识别</option>
            {devices.map((d) => <option key={d} value={d}>{d === 'Router' ? '路由器' : d}</option>)}
          </Select>
        </label>
        <div className="col-span-2 sm:col-span-1">
          <SegmentedControl<Mode> aria-label="检索方式" value={mode} onValueChange={(v) => { if (!busy) { setMode(v); debug.reset(); } }}
            items={[{ value: 'hybrid', label: '混合检索' }, { value: 'keyword', label: '仅关键词' }]} />
        </div>
      </div>
      <Textarea aria-label="调试问题" placeholder="例如，如何在 Android 上导入订阅？" rows={3} maxLength={512} disabled={busy}
        value={question} onChange={(e) => { setQuestion(e.target.value); debug.reset(); }} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex-[1_1_15rem] text-xs leading-5 text-secondary">{mode === 'hybrid'
          ? '启用向量检索时，过滤后的问题将发送给已配置的向量供应商并计入每日额度。'
          : '仅在本地检索，不消耗向量额度。'}调试不会生成回复或写入聊天记录。</p>
        <Button type="submit" disabled={busy || !question.trim()} loading={busy}><Search />运行检索</Button>
      </div>
    </form>
    <div aria-live="polite">
      {debug.isError && <p role="alert" className="text-sm text-danger">{debug.error.message}</p>}
      {debug.data && <Result data={debug.data} />}
    </div>
  </div>;
}

export function RagDebugger({ dirty }: { dirty: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}><Search />调试检索</Button>
    <Dialog open={open} onOpenChange={setOpen} title="调试检索">
      <DialogContent className="max-w-4xl">{open && <DebugForm dirty={dirty} />}</DialogContent>
    </Dialog>
  </>;
}
