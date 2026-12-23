import { useState } from 'react';
import { formatBytes } from '@/lib/format';
import { useI18n } from '@/providers/i18n';

interface TrafficRingGaugeProps {
  uploadBytes: number;
  downloadBytes: number;
  totalBytes: number;
  resetDays?: number | null;
  avgDailyBytes?: number;
}

type RingMode = 'remaining' | 'percent' | 'forecast';

export function TrafficRingGauge({
  uploadBytes,
  downloadBytes,
  totalBytes,
  resetDays,
  avgDailyBytes = 0,
}: TrafficRingGaugeProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<RingMode>('remaining');

  const usedBytes = uploadBytes + downloadBytes;
  const remainingBytes = Math.max(0, totalBytes - usedBytes);
  const safeTotal = Math.max(1, totalBytes);
  const usedRatio = totalBytes > 0 ? Math.min(1, usedBytes / safeTotal) : 0;
  const upRatio = totalBytes > 0 ? Math.min(usedRatio, uploadBytes / safeTotal) : 0;
  const downRatio = Math.max(0, usedRatio - upRatio);

  const usedPct = Math.round(usedRatio * 1000) / 10;
  const estDaysLeft =
    avgDailyBytes > 0 ? Math.min(999, Math.max(0, Math.floor(remainingBytes / avgDailyBytes))) : null;

  const downStroke =
    usedPct >= 92 ? 'var(--danger)' : usedPct >= 78 ? 'var(--warning)' : 'var(--brand)';
  const upStroke = '#6366f1';

  const cycleMode = () => {
    setMode((prev) =>
      prev === 'remaining' ? 'percent' : prev === 'percent' ? 'forecast' : 'remaining',
    );
  };

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-6">
      <button
        type="button"
        onClick={cycleMode}
        title={t('dash.ringSwitchHint')}
        aria-label={`${t('dash.remainingTraffic')}: ${formatBytes(remainingBytes)} (${usedPct}%)`}
        className="group relative flex h-34 w-34 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-brand cursor-pointer"
      >
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90 overflow-visible" aria-hidden="true">
          {/* Frosted background track */}
          <circle
            cx="60"
            cy="60"
            r="48"
            fill="none"
            stroke="color-mix(in srgb, var(--fg-primary) 10%, transparent)"
            strokeWidth="10"
          />
          {/* Download arc */}
          {downRatio > 0 && (
            <circle
              cx="60"
              cy="60"
              r="48"
              fill="none"
              stroke={downStroke}
              strokeWidth="10"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${Math.max(1.2, downRatio * 100)} 100`}
              strokeDashoffset={-(upRatio * 100)}
              className="transition-[stroke-dasharray,stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ filter: `drop-shadow(0 0 6px color-mix(in srgb, ${downStroke} 45%, transparent))` }}
            />
          )}
          {/* Upload arc */}
          {upRatio > 0 && (
            <circle
              cx="60"
              cy="60"
              r="48"
              fill="none"
              stroke={upStroke}
              strokeWidth="10"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${Math.max(1.2, upRatio * 100)} 100`}
              strokeDashoffset={0}
              className="transition-[stroke-dasharray,stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          )}
        </svg>

        <div className="pointer-events-none absolute inset-3 flex flex-col items-center justify-center rounded-full text-center px-2">
          {mode === 'remaining' && (
            <>
              <span className="text-[11px] font-medium text-secondary">
                {t('dash.remainingTraffic')}
              </span>
              <strong
                dir="ltr"
                className="mt-0.5 font-[var(--font-display)] text-base font-bold tracking-tight text-foreground tabular-nums"
              >
                {formatBytes(remainingBytes)}
              </strong>
              <span className="mt-0.5 text-[10px] text-muted tabular-nums">
                {resetDays && resetDays > 0
                  ? t('dash.resetInDays', { days: resetDays })
                  : `${(100 - usedPct).toFixed(1)}%`}
              </span>
            </>
          )}

          {mode === 'percent' && (
            <>
              <span className="text-[11px] font-medium text-secondary">{t('dash.ringUsedPct')}</span>
              <strong
                dir="ltr"
                className="mt-0.5 font-[var(--font-display)] text-lg font-bold tracking-tight text-foreground tabular-nums"
              >
                {usedPct.toFixed(1)}%
              </strong>
              <span className="mt-0.5 text-[10px] text-muted tabular-nums">
                / {formatBytes(totalBytes)}
              </span>
            </>
          )}

          {mode === 'forecast' && (
            <>
              <span className="text-[11px] font-medium text-secondary">{t('dash.ringDailyAvg')}</span>
              <strong
                dir="ltr"
                className="mt-0.5 font-[var(--font-display)] text-sm font-bold tracking-tight text-foreground tabular-nums"
              >
                {formatBytes(avgDailyBytes)}/d
              </strong>
              <span className="mt-0.5 text-[10px] text-muted tabular-nums">
                {estDaysLeft !== null
                  ? t('dash.ringEstDays', { days: estDaysLeft })
                  : t('dash.permanent')}
              </span>
            </>
          )}
        </div>
      </button>

      <div className="flex-1 w-full space-y-2.5 text-xs tabular-nums">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-secondary">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: downStroke }} />
            <span>↓ {t('dash.downloadLabel')}</span>
          </span>
          <strong dir="ltr" className="font-semibold text-foreground">
            {formatBytes(downloadBytes)}
          </strong>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-secondary">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: upStroke }} />
            <span>↑ {t('dash.uploadLabel')}</span>
          </span>
          <strong dir="ltr" className="font-semibold text-foreground">
            {formatBytes(uploadBytes)}
          </strong>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
          <span className="text-secondary">{t('plan.trafficQuota')}</span>
          <span dir="ltr" className="font-medium text-secondary">
            {formatBytes(usedBytes)} / {formatBytes(totalBytes)}
          </span>
        </div>
      </div>
    </div>
  );
}
