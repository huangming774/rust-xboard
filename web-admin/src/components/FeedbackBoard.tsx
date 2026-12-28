import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Glass } from 'glisse';
import { BookOpen, Check, ChevronDown, FilePenLine, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { adminPathParams, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { Button } from '@/components/ui/button';
import { useToast } from '@/providers/toast';

const key = ['admin', 'ai', 'feedback'] as const;
type Action = { type: 'guide' | 'review'; item: Schemas['FeedbackCase'] };

export function FeedbackBoard({ enabled }: { enabled: boolean }) {
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const toast = useToast();
  const report = useQuery({
    queryKey: [...key, page],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/ai/feedback', {
      params: { path: adminPathParams(), query: { page } },
    })),
  });
  const action = useMutation({
    mutationFn: async ({ type, item }: Action) => {
      const params = { path: adminPathParams() };
      const body = { message_id: item.message_id, revision: item.revision };
      if (type === 'guide') {
        return unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/feedback/guide', { params, body }));
      }
      return unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/feedback/review', { params, body }));
    },
    onSuccess: (_, { type }) => {
      if (type === 'guide') void client.invalidateQueries({ queryKey: ['admin', 'knowledge'] });
      toast.success(type === 'guide' ? '已生成隐藏草稿，请审核后再开启展示' : '已标记为已核查');
    },
    onError: error => toast.error(error.message),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const data = report.data;
  const responses = data ? data.solved + data.unsolved : 0;
  const pages = Math.max(1, Math.ceil((data?.total_cases ?? 0) / 10));
  return <Glass variant="regular" className="rounded-2xl p-4 sm:p-5" aria-labelledby="feedback-heading">
    <div className="flex items-center justify-between gap-3">
      <div>
        <h2 id="feedback-heading" className="text-sm font-semibold">客服质量 · 近 30 天</h2>
        <p className="mt-1 text-xs text-secondary">解决率只统计明确选择解决状态的回答。用户修改评价后按最新结果计算。</p>
      </div>
      <Button type="button" variant="outline" size="sm" aria-label="刷新评价" loading={report.isFetching} onClick={() => void report.refetch()}><RefreshCw /></Button>
    </div>
    {report.error && <p className="mt-3 text-sm text-danger" role="alert">{report.error.message}</p>}
    {data && <>
      <dl className="my-4 grid grid-cols-2 gap-3 rounded-xl bg-subtle/50 px-4 py-3 md:grid-cols-4">
        {[
          ['解决率', responses ? (100 * data.solved / responses).toFixed(1) + '%' : '—'],
          ['已解决 / 未解决', data.solved + ' / ' + data.unsolved],
          ['有帮助 / 没帮助', data.likes + ' / ' + data.dislikes],
          ['待核查', data.pending],
        ].map(([label, value]) => <div key={label}><dt className="text-xs text-secondary">{label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      <h3 className="text-sm font-semibold">错误回答与未解决问题</h3>
      <p className="my-2 text-xs leading-relaxed text-secondary">优先显示待核查和高频问题。生成教程会将脱敏问题发送给默认模型，草稿保存在知识库，默认隐藏。</p>
      {!data.cases.length && <p className="py-3 text-center text-sm text-secondary">当前页暂无反馈记录</p>}
      <div className="divide-y divide-border">
        {data.cases.map(item => <details key={item.message_id} className="group text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-3 py-3">
            <span className={'shrink-0 text-xs font-medium ' + (item.reviewed_at ? 'text-secondary' : 'text-brand')}>
              {item.reviewed_at ? '已核查' : '待核查'}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.question}</span>
            {item.knowledge_id != null && <BookOpen size={15} aria-label="已关联文档" />}
            <span className="shrink-0 text-xs text-secondary">{item.frequency} 次</span>
            <ChevronDown size={16} className="shrink-0 group-open:rotate-180" />
          </summary>
          <div className="mb-3 space-y-3 rounded-xl bg-subtle/50 p-4 leading-relaxed [overflow-wrap:anywhere]">
            <p className="text-xs text-secondary">
              #{item.message_id} · {item.model || '未知模型'} · {new Date(item.updated_at).toLocaleString()}
              {item.helpful === false && ' · 没帮助'}{item.resolved === false && ' · 未解决'}
            </p>
            <p className="font-medium">{item.question}</p>
            <p>{item.answer}</p>
            {item.comment && <p className="border-l-2 border-brand pl-3">用户反馈 · {item.comment}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {item.knowledge_id != null ? <Link className="inline-flex items-center gap-1.5 font-medium text-brand"
                to="/content" hash={'guide-' + item.knowledge_id}><BookOpen size={16} />审核文档 #{item.knowledge_id}</Link> :
                <Button type="button" size="sm" disabled={!enabled || action.isPending} title={!enabled ? '请先启用 AI 助手' : undefined}
                  loading={action.isPending && action.variables.item === item && action.variables.type === 'guide'}
                  onClick={() => action.mutate({ type: 'guide', item })}><FilePenLine />生成教程草稿</Button>}
              {!item.reviewed_at && <Button type="button" variant="outline" size="sm" disabled={action.isPending}
                onClick={() => action.mutate({ type: 'review', item })}><Check />标为已核查</Button>}
            </div>
          </div>
        </details>)}
      </div>
      {(page > 1 || pages > 1) && <div className="mt-3 flex items-center justify-end gap-3 text-xs">
        <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
        {page} / {pages}
        <Button type="button" size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </>}
  </Glass>;
}
