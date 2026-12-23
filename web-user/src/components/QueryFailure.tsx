import { Glass } from 'glisse';
import { AlertTriangle, Clock, RefreshCw, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiRequestError } from '@/api/client';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/providers/i18n';

interface QueryLike {
  error?: unknown;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
}

export function QueryFailure({ query }: { query: QueryLike }) {
  const { t } = useI18n();
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [cooldown, setCooldown] = useState(0);

  const err = query.error;
  const status = err instanceof ApiRequestError ? err.status : undefined;
  const detailMsg = err instanceof Error && err.message ? err.message : null;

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

  useEffect(() => {
    if (status !== 429) return;
    setCooldown(10);
    const timer = window.setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const Icon = offline ? WifiOff : status === 429 ? Clock : AlertTriangle;
  const headline = offline
    ? t('error.offlineTitle')
    : status === 429
      ? t('error.rateLimitedTitle')
      : t('common.loadFailed');

  return (
    <Glass
      variant="regular"
      tint="color-mix(in srgb, var(--danger) 10%, transparent)"
      role="alert"
      className="xb-card flex flex-wrap items-center justify-between gap-3.5 rounded-2xl p-4 sm:px-5 text-sm"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-danger/15 text-danger">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-foreground">{headline}</p>
          {detailMsg && detailMsg !== headline && (
            <p className="mt-0.5 truncate text-xs text-secondary">{t(detailMsg)}</p>
          )}
        </div>
      </div>

      <Button
        type="button"
        variant="outline"
        size="sm"
        loading={query.isFetching}
        disabled={cooldown > 0}
        icon={<RefreshCw />}
        onClick={() => void query.refetch()}
      >
        {cooldown > 0 ? `${t('common.retry')} (${cooldown}s)` : t('common.retry')}
      </Button>
    </Glass>
  );
}
