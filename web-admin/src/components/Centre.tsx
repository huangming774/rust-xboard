import { Glass } from 'glisse';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

export function Panel({
  title,
  tools,
  children,
  className = '',
}: {
  title: string;
  tools?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Glass variant="regular" className={'min-w-0 rounded-2xl p-4 sm:p-6 ' + className}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold text-foreground">{title}</h2>
        {tools}
      </div>
      {children}
    </Glass>
  );
}

export function Table({
  headings,
  children,
  empty,
}: {
  headings: string[];
  children: ReactNode;
  empty?: string;
}) {
  if (empty) return <p className="py-5 text-sm text-secondary">{empty}</p>;
  return (
    <div className="max-h-[26rem] overflow-auto">
      <table className="w-full text-start text-sm tabular-nums">
        <thead className="sticky top-0 z-10 bg-subtle/80 backdrop-blur-md text-xs text-secondary">
          <tr>
            {headings.map((h) => (
              <th
                key={h}
                className="whitespace-nowrap border-b border-border px-3 py-2 text-end font-medium first:pl-0 first:text-start last:pr-1"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60 [&_td]:whitespace-nowrap [&_td]:px-3 [&_td]:py-3 [&_td]:text-end [&_td:first-child]:pl-0 [&_td:first-child]:text-start [&_td:last-child]:pr-1">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function ReadError({
  query,
}: {
  query: { error: Error | null; isFetching: boolean; refetch: () => Promise<unknown> };
}) {
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const onOffline = () => setOffline(true);
    const onOnline = () => {
      setOffline(false);
      void query.refetch();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [query]);

  const Icon = offline ? WifiOff : AlertTriangle;

  return (
    <Glass
      variant="regular"
      tint="color-mix(in srgb, var(--danger) 10%, transparent)"
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-sm"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-danger/15 text-danger">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-foreground">
            {offline ? '当前网络已断开，恢复连接后将自动重试' : '数据读取失败'}
          </p>
          {query.error?.message && (
            <p className="mt-0.5 truncate text-xs text-secondary">{query.error.message}</p>
          )}
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        icon={<RefreshCw />}
        loading={query.isFetching}
        onClick={() => void query.refetch()}
      >
        重试
      </Button>
    </Glass>
  );
}

export function ratio(n: number, base: number) {
  return base ? ((n * 100) / base).toFixed(1) + '%' : '—';
}

export function Metric({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-secondary">{label}</p>
      <p className="my-1.5 break-words text-xl font-bold tabular-nums sm:text-2xl">{value}</p>
      <p className="text-xs leading-5 text-secondary">{hint}</p>
    </div>
  );
}
