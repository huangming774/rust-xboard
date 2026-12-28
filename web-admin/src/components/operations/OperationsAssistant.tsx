import { useMutation } from '@tanstack/react-query';
import { Glass } from 'glisse';
import { Bot, CornerDownLeft, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const examples = ['现在有哪些异常节点？', '最近 7 天营收变化如何？', '本月服务器成本是多少？'];

export function OperationsAssistant() {
  const [question, setQuestion] = useState('');
  const [explain, setExplain] = useState(false);
  const ask = useMutation({
    mutationFn: async (body: Schemas['OperationsQuestion']) => unwrapEnvelope(
      await apiClient.POST('/api/v2/{secure_path}/ai/operations', { params: { path: adminPathParams() }, body }),
    ),
  });
  const run = (text: string) => {
    if (ask.isPending || !text.trim()) return;
    setQuestion(text);
    ask.mutate({ question: text.trim(), explain });
  };
  const result = ask.data;
  return <Glass variant="regular" className="min-w-0 space-y-3 rounded-2xl p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold"><Bot className="size-5 text-brand" />AI 运维助手</h2>
      <label className="flex items-center gap-1.5 text-xs">
        <input type="checkbox" className="accent-brand" checked={explain} disabled={ask.isPending}
          onChange={e => setExplain(e.target.checked)} />使用 AI 解读汇总数据
      </label>
    </div>
    <form onSubmit={e => { e.preventDefault(); run(question); }} className="flex items-center gap-2">
      <Input placeholder="查询节点状态、营收或成本…" aria-label="运维问题" value={question} maxLength={200}
        disabled={ask.isPending} onChange={e => setQuestion(e.target.value)} className="min-w-0 flex-1" />
      <Button className="shrink-0" type="submit" disabled={!question.trim()} loading={ask.isPending}>
        <CornerDownLeft />查询
      </Button>
    </form>
    <div className="flex flex-wrap gap-2 text-xs text-secondary">
      {examples.map(example => <button key={example} type="button" className="rounded-full bg-subtle/70 px-3 py-1.5 transition-colors hover:text-brand"
        onClick={() => run(example)} disabled={ask.isPending}>{example}</button>)}
    </div>
    <p className="text-xs text-secondary">节点按当前状态查询。账务默认近 7 天，支持今天、昨天、本周、上周、本月、上月及近 1–90 天，对比前一等长时段。</p>
    {ask.error && <p role="alert" className="text-sm text-danger">{ask.error.message}</p>}
    {result && <div role="status" className="space-y-2 rounded-xl bg-subtle/50 p-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
      <p className="text-xs text-secondary">{ask.variables.question} · {new Date(ask.submittedAt).toLocaleTimeString()}</p>
      <p className="whitespace-pre-line font-medium tabular-nums">{result.facts}</p>
      {result.details.length > 0 && <ul className="grid gap-1 text-xs text-secondary sm:grid-cols-2">
        {result.details.map((item, index) => <li key={index}>{item}</li>)}
      </ul>}
      {result.analysis && <p className="border-t border-border pt-2"><Sparkles className="mr-1 inline size-4 text-brand" />AI 解读 · {result.analysis}</p>}
      {result.warning && <p className="text-xs text-secondary">{result.warning}</p>}
    </div>}
  </Glass>;
}
