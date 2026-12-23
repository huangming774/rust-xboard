import { useCallback, useRef, useState } from 'react';
import { Modal } from 'glisse';
import { Button } from './button';
import { useToast } from '@/providers/toast';

type Confirmation = { title: string; details: string; run: () => Promise<unknown> };

export function useConfirm() {
  const [action, setAction] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const executing = useRef(false);
  const toast = useToast();
  const confirm = useCallback((title: string, details: string, run: Confirmation['run']) => {
    if (!executing.current) setAction({ title, details, run });
  }, []);
  const execute = async () => {
    if (executing.current || !action) return;
    executing.current = true;
    setBusy(true);
    try {
      await action.run();
      setAction(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '操作失败，请刷新后重试');
    } finally {
      executing.current = false;
      setBusy(false);
    }
  };
  const dialog = (
    <Modal open={!!action} title={action?.title ?? '确认操作'}
      onOpenChange={(open) => { if (!open && !executing.current) setAction(null); }}>
      <p className="break-words text-sm leading-6 text-secondary">{action?.details}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => setAction(null)}>返回</Button>
        <Button type="button" variant="danger" loading={busy} onClick={() => void execute()}>确认操作</Button>
      </div>
    </Modal>
  );
  return { confirm, dialog };
}
