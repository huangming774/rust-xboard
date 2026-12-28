import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button, Modal } from 'glisse';
import { Activity, CheckCheck, Headset, RefreshCw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/providers/i18n';
import { useToast } from '@/providers/toast';

const action = 'inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--ai-user-bubble)] aria-pressed:bg-[var(--ai-user-bubble)] aria-pressed:text-[var(--ai-accent)] disabled:opacity-50';
const field = 'mt-1 block w-full rounded-xl border border-current/20 bg-transparent px-3 py-2 text-sm';
type Feedback = Schemas['AnswerFeedback'];

export function ConnectionTest({ insert }: { insert: (text: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const check = useMutation({
    mutationFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/ai/diagnosis')),
  });
  const info = check.data;
  return <>
    <button type="button" className={action + ' text-[var(--ai-accent)]'}
      onClick={() => { setOpen(true); check.mutate(); }}>
      <Activity size={15} />{t('desk.diagnose')}
    </button>
    <Modal open={open} onOpenChange={setOpen} title={t('desk.diagnose')}>
      <Modal.Body>
        <div className="space-y-4 text-sm" aria-live="polite">
          {check.isPending && <p>{t('desk.checking')}</p>}
          {check.error && <p role="alert">{check.error.message}</p>}
          {info && <>
            <div className="rounded-2xl bg-current/5 p-4">
              <h3 className="flex items-center gap-2 text-base font-semibold"><Activity size={18} />{info.result}</h3>
              <p className="mt-2 leading-relaxed">{info.advice}</p>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-3 tabular-nums">
              <dt>{t('desk.plan')}</dt><dd className="text-right">{info.plan ?? '—'}</dd>
              {info.expires_at && <><dt>{t('desk.expiry')}</dt><dd className="text-right">{new Date(info.expires_at).toLocaleString()}</dd></>}
              <dt>{t('desk.traffic')}</dt><dd className="text-right">{formatBytes(info.remaining_bytes)} / {formatBytes(info.total_bytes)}</dd>
              <dt>{t('desk.nodes')}</dt><dd className="text-right">{info.visible_nodes == null ? t('desk.skipped') : info.online_nodes + ' / ' + info.visible_nodes}</dd>
            </dl>
            <p className="text-xs opacity-75">{t('desk.local')}</p>
          </>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" icon={<RefreshCw />} loading={check.isPending} onClick={() => check.mutate()}>{t('desk.retry')}</Button>
            {info && <Button type="button" onClick={() => {
              insert(t('desk.prompt', { result: info.result + '。' + info.advice }));
              setOpen(false);
            }}>{t('desk.insert')}</Button>}
          </div>
        </div>
      </Modal.Body>
    </Modal>
  </>;
}

export function AnswerActions({ message }: { message: Schemas['AiMessageDto'] }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<Feedback | null>(null);
  const [ticket, setTicket] = useState<Schemas['HandoffPreview'] | null>(null);
  const [created, setCreated] = useState(false);
  const current: Feedback = message.feedback ?? { message_id: message.id };
  const rate = useMutation({
    mutationFn: async (body: Feedback) => unwrapEnvelope(await apiClient.POST('/api/v1/user/ai/feedback', { body })),
    onSuccess: (feedback) => {
      client.setQueryData<Schemas['AiMessageDto'][]>(['user', 'ai', 'messages', message.session_id],
        rows => rows?.map(row => row.id === message.id ? { ...row, feedback } : row));
      setPending(null);
      toast.success(t('desk.received'));
    },
    onError: error => toast.error(error.message),
  });
  const choose = (change: Partial<Feedback>) => {
    const next = { ...current, ...change };
    if (next.helpful === false || next.resolved === false) setPending(next);
    else rate.mutate(next);
  };
  const preview = useMutation({
    mutationFn: async () => unwrapEnvelope(await apiClient.POST('/api/v1/user/ai/handoff', { body: { message_id: message.id } })),
    onSuccess: data => { create.reset(); setTicket(data); },
    onError: error => toast.error(error.message),
  });
  const create = useMutation({
    mutationFn: async (body: Schemas['HandoffPreview']) => unwrapEnvelope(await apiClient.POST('/api/v1/user/ticket/save', {
      body: { subject: body.subject.trim(), message: body.message.trim(), level: 0 },
    })),
    onSuccess: () => {
      setTicket(null);
      setCreated(true);
      void client.invalidateQueries({ queryKey: ['user', 'tickets'] });
      void client.invalidateQueries({ queryKey: ['user', 'stat'] });
      toast.success(t('ticket.createdSuccess'));
    },
  });
  return <div className="mt-1 flex flex-wrap items-center gap-1 text-[var(--ai-secondary)]">
    {message.status === 'completed' && <>
      <button type="button" disabled={rate.isPending} className={action} aria-pressed={current.helpful === true}
        onClick={() => choose({ helpful: true })}><ThumbsUp size={14} />{t('desk.like')}</button>
      <button type="button" disabled={rate.isPending} className={action} aria-pressed={current.helpful === false}
        onClick={() => choose({ helpful: false })}><ThumbsDown size={14} />{t('desk.dislike')}</button>
      <span className="mx-1 h-3 w-px bg-current opacity-25" aria-hidden />
      <button type="button" disabled={rate.isPending} className={action} aria-pressed={current.resolved === true}
        onClick={() => choose({ resolved: true })}><CheckCheck size={14} />{t('desk.solved')}</button>
      <button type="button" disabled={rate.isPending} className={action} aria-pressed={current.resolved === false}
        onClick={() => choose({ resolved: false })}>{t('desk.unsolved')}</button>
    </>}
    {created ? <Link className={action} to="/tickets">{t('ticket.title')}</Link> :
      <button type="button" className={action + ' text-[var(--ai-accent)]'} disabled={preview.isPending}
        onClick={() => preview.mutate()}><Headset size={14} />{t('desk.handoff')}</button>}
    {pending && <Modal open onOpenChange={open => { if (!open && !rate.isPending) setPending(null); }} title={t('desk.report')}>
      <Modal.Body>
        <p className="mb-3 text-sm">{t('desk.consent')}</p>
        <textarea aria-label={t('desk.comment')} placeholder={t('desk.comment')} maxLength={240} rows={4} className={field}
          value={pending.comment ?? ''} onChange={e => setPending({ ...pending, comment: e.target.value })} />
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" disabled={rate.isPending} onClick={() => setPending(null)}>{t('common.cancel')}</Button>
          <Button type="button" loading={rate.isPending} onClick={() => rate.mutate(pending)}>{t('desk.submit')}</Button>
        </div>
      </Modal.Body>
    </Modal>}
    {ticket && <Modal open onOpenChange={open => { if (!open && !create.isPending) setTicket(null); }} title={t('desk.handoff')}>
      <Modal.Body>
        <div className="space-y-3 text-sm">
          <p>{t('desk.preview')}</p>
          <label className="block">{t('ticket.subject')}<input className={field} maxLength={120} value={ticket.subject}
            onChange={e => setTicket({ ...ticket, subject: e.target.value })} /></label>
          <label className="block">{t('desk.summary')}<textarea rows={7} className={field} value={ticket.message}
            onChange={e => setTicket({ ...ticket, message: e.target.value })} /></label>
          {create.error && <p role="alert" className="text-danger">{create.error.message} <Link to="/tickets" className="underline">{t('ticket.title')}</Link></p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" disabled={create.isPending} onClick={() => setTicket(null)}>{t('common.cancel')}</Button>
            <Button type="button" disabled={!ticket.subject.trim() || !ticket.message.trim()} loading={create.isPending}
              onClick={() => create.mutate(ticket)}>{t('desk.confirm')}</Button>
          </div>
        </div>
      </Modal.Body>
    </Modal>}
  </div>;
}
