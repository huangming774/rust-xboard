import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, Sparkles } from 'lucide-react';
import { adminPathParams, apiClient, unwrapEnvelope } from '@/api/client';
import { Button } from '@/components/ui/button';

export function TicketAssistant({ ticketId, messageId, canInsert, insert }: {
  ticketId: number; messageId: number; canInsert: boolean; insert: (text: string) => void;
}) {
  const cache = useQueryClient();
  const queryKey = ['admin', 'ticket-analysis', ticketId, messageId];
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => unwrapEnvelope(await apiClient.GET('/api/v2/{secure_path}/ai/ticket', {
      params: { path: adminPathParams(), query: { id: ticketId } }, signal,
    })),
    retry: 1,
    refetchInterval: (q) => q.state.data?.automatic && !q.state.data.item?.by_model ? 15_000 : false,
  });
  const generate = useMutation({
    mutationFn: async () => unwrapEnvelope(await apiClient.POST('/api/v2/{secure_path}/ai/ticket/generate', {
      params: { path: adminPathParams() }, body: { ticket_id: ticketId, message_id: messageId },
    })),
    onSuccess: async (data) => {
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, data);
    },
    onError: () => { void cache.invalidateQueries({ queryKey: ['admin', 'ticket-detail', ticketId] }); },
  });
  if (query.isError) return (
    <div className="flex items-center gap-2 px-4 py-2 text-xs text-secondary" role="alert">
      工单助手暂不可用。<Button size="sm" variant="ghost" onClick={() => void query.refetch()}>重试</Button>
    </div>
  );
  const item = query.data?.item;
  if (!item || item.message_id !== messageId || item.ticket_id !== ticketId) return null;
  return (
    <section aria-label="工单助手" className="min-w-0 border-t border-border bg-brand-soft/40 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-brand" />
          <h3 className="text-sm font-semibold">工单助手</h3>
          <span className="rounded-md bg-brand-soft px-2 py-1 text-xs font-medium text-brand">{item.category}</span>
          <span className="text-xs text-secondary">{item.by_model ? 'AI 分析' : '本地初判'}</span>
        </div>
        {!item.by_model && query.data?.ai_enabled && (
          <Button type="button" size="sm" variant="outline" loading={generate.isPending} onClick={() => generate.mutate()}>
            生成 AI 草稿
          </Button>
        )}
      </div>
      <p className="mt-2 break-words text-sm leading-6">{item.summary}</p>
      {!item.by_model && query.data?.ai_enabled && (
        <p className="mt-1 text-xs leading-5 text-secondary">
          {query.data.automatic ? '已开启自动分析。' : ''}生成时会将过滤后的主题、最近 6 条消息和相关公开教程交给默认模型。
        </p>
      )}
      {generate.error && <p className="mt-2 text-xs text-danger" role="alert">{generate.error.message}</p>}
      <div className="mt-3 rounded-xl border border-border bg-surface/70 p-3">
        <p className="whitespace-pre-wrap break-words text-sm leading-6 text-foreground">{item.draft}</p>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-secondary">{canInsert ? '仅客服可见，请核实后发送。' : '回复框已有内容，清空后可填入。'}</span>
          <Button type="button" size="sm" variant="outline" disabled={!canInsert || generate.isPending} onClick={() => insert(item.draft)}>
            <ArrowDownToLine className="size-4" />填入回复框
          </Button>
        </div>
      </div>
    </section>
  );
}
