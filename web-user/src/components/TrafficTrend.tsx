import { useQuery } from '@tanstack/react-query';
import { Glass } from 'glisse';
import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { apiClient, unwrapEnvelope } from '@/api/client';
import { QueryFailure } from '@/components/QueryFailure';
import { Card, SegmentedControl } from '@/components/ui/controls';
import { ChartSkeleton } from '@/components/ui/skeleton';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';

type ChartStyle = 'area' | 'bar';

interface PointData {
  day: string;
  upload: number;
  download: number;
}

function buildSmoothSvgPath(coords: readonly [number, number][]): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0]![0]} ${coords[0]![1]}`;
  let d = `M ${coords[0]![0].toFixed(2)} ${coords[0]![1].toFixed(2)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)]!;
    const p1 = coords[i]!;
    const p2 = coords[i + 1]!;
    const p3 = coords[Math.min(coords.length - 1, i + 2)]!;
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = Math.min(100, Math.max(0, p1[1] + (p2[1] - p0[1]) / 6));
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = Math.min(100, Math.max(0, p2[1] - (p3[1] - p1[1]) / 6));
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return d;
}

export function TrafficTrend() {
  const { t } = useI18n();
  const [days, setDays] = useState(30);
  const [chartStyle, setChartStyle] = useState<ChartStyle>('area');
  const [showUpload, setShowUpload] = useState(true);
  const [showDownload, setShowDownload] = useState(true);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const svgWrapRef = useRef<HTMLDivElement>(null);

  const query = useQuery({
    queryKey: ['user', 'traffic-trend'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/stat/trafficTrend')),
    staleTime: 60_000,
  });

  const points: PointData[] = useMemo(() => {
    const records = new Map((query.data ?? []).map((d) => [d.day, d]));
    const now = Date.now();
    return Array.from({ length: days }, (_, i) => {
      const day = new Date(now - (days - i - 1) * 86400000).toISOString().slice(0, 10);
      return records.get(day) ?? { day, upload: 0, download: 0 };
    });
  }, [query.data, days]);

  if (query.isError) return <QueryFailure query={query} />;
  if (!query.data) return <ChartSkeleton />;

  const visibleValue = (p: PointData) =>
    (showUpload ? p.upload : 0) + (showDownload ? p.download : 0);

  const sums = points.map(visibleValue);
  const totalWindowBytes = sums.reduce((a, b) => a + b, 0);
  const avgBytes = days > 0 ? totalWindowBytes / days : 0;
  const peak = Math.max(1, ...sums);
  const activeIndex =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < points.length
      ? selectedIdx
      : points.length - 1;
  const active = points[activeIndex]!;

  const width = 600;
  const height = 100;
  const xFor = (i: number) => (points.length <= 1 ? width / 2 : (i / (points.length - 1)) * width);
  const yFor = (val: number) => height - Math.min(1, val / peak) * (height - 8) - 2;

  const totalCoords = points.map((p, i): [number, number] => [xFor(i), yFor(visibleValue(p))]);
  const upCoords = points.map((p, i): [number, number] => [
    xFor(i),
    yFor(showUpload ? p.upload : 0),
  ]);

  const totalLinePath = buildSmoothSvgPath(totalCoords);
  const totalAreaPath = `${totalLinePath} L ${width} ${height} L 0 ${height} Z`;
  const upLinePath = buildSmoothSvgPath(upCoords);
  const upAreaPath = `${upLinePath} L ${width} ${height} L 0 ${height} Z`;
  const avgY = yFor(avgBytes);
  const activeXPercent = points.length <= 1 ? 50 : (activeIndex / (points.length - 1)) * 100;

  const handlePointerScrub = (e: PointerEvent<HTMLDivElement>) => {
    const el = svgWrapRef.current;
    if (!el || points.length === 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.round(ratio * (points.length - 1));
    setSelectedIdx(idx);
  };

  return (
    <Card className="space-y-5 p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold text-secondary">{t('traffic.title')} · UTC</h2>
          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <strong dir="ltr" className="font-[var(--font-display)] text-2xl font-bold tabular-nums">
              {formatBytes(totalWindowBytes)}
            </strong>
            <span className="text-xs text-secondary tabular-nums">
              {t('dash.ringDailyAvg')} {formatBytes(avgBytes)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="sm"
            aria-label={t('traffic.chartMode')}
            value={chartStyle}
            onValueChange={(v) => setChartStyle(v)}
            items={[
              { value: 'area', label: t('traffic.modeArea') },
              { value: 'bar', label: t('traffic.modeBar') },
            ]}
          />
          <SegmentedControl
            size="sm"
            aria-label={t('traffic.title')}
            value={String(days)}
            items={[7, 30, 60].map((n) => ({ value: String(n), label: t('traffic.days', { n }) }))}
            onValueChange={(n) => {
              setDays(Number(n));
              setSelectedIdx(null);
            }}
          />
        </div>
      </div>

      {/* Interactive Series Filter & Active Day Floating Readout */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
        <Glass
          variant="regular"
          aria-live="polite"
          className="inline-flex flex-wrap items-center gap-3 rounded-full px-3.5 py-1.5"
        >
          <strong className="text-foreground">{active.day}</strong>
          <span className="text-secondary">
            Σ {formatBytes(visibleValue(active))}
          </span>
          {showDownload && (
            <span className="font-medium text-brand">↓ {formatBytes(active.download)}</span>
          )}
          {showUpload && (
            <span className="font-medium text-success">↑ {formatBytes(active.upload)}</span>
          )}
        </Glass>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={showDownload}
            onClick={() => {
              if (showDownload && !showUpload) return;
              setShowDownload((v) => !v);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
              showDownload
                ? 'border-brand/50 bg-brand-soft text-brand'
                : 'border-border/70 text-muted opacity-60',
            )}
          >
            <span className="h-2 w-2 rounded-full bg-brand" />
            <span>↓ {t('dash.downloadLabel')}</span>
          </button>

          <button
            type="button"
            aria-pressed={showUpload}
            onClick={() => {
              if (showUpload && !showDownload) return;
              setShowUpload((v) => !v);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
              showUpload
                ? 'border-success/50 bg-success/12 text-success'
                : 'border-border/70 text-muted opacity-60',
            )}
          >
            <span className="h-2 w-2 rounded-full bg-success" />
            <span>↑ {t('dash.uploadLabel')}</span>
          </button>
        </div>
      </div>

      <div dir="ltr">
        {chartStyle === 'area' ? (
          <div
            ref={svgWrapRef}
            onPointerMove={handlePointerScrub}
            onPointerDown={handlePointerScrub}
            className="relative h-42 w-full select-none touch-pan-y cursor-crosshair border-b border-border/80"
          >
            <svg
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
              className="h-full w-full overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="xb-trend-total" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.02" />
                </linearGradient>
                <linearGradient id="xb-trend-up" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--success)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--success)" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Daily average dashed reference line */}
              {avgBytes > 0 && (
                <line
                  x1={0}
                  y1={avgY}
                  x2={width}
                  y2={avgY}
                  stroke="color-mix(in srgb, var(--fg-secondary) 35%, transparent)"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
              )}

              {showDownload && (
                <>
                  <path d={totalAreaPath} fill="url(#xb-trend-total)" />
                  <path
                    d={totalLinePath}
                    fill="none"
                    stroke="var(--brand)"
                    strokeWidth="2.2"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}

              {showUpload && (
                <>
                  <path d={upAreaPath} fill="url(#xb-trend-up)" />
                  <path
                    d={upLinePath}
                    fill="none"
                    stroke="var(--success)"
                    strokeWidth="1.8"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
            </svg>

            {/* Active crosshair & dot */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-brand/50"
              style={{ left: `${activeXPercent}%` }}
            >
              <span
                className="absolute -translate-x-1/2 -translate-y-1/2 h-3 w-3 rounded-full border-2 border-white bg-brand shadow-sm"
                style={{ top: `${yFor(visibleValue(active))}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="flex h-42 items-end gap-px border-b border-border/80 sm:gap-1">
            {points.map((p, idx) => {
              const upH = showUpload ? (p.upload * 100) / peak : 0;
              const downH = showDownload ? (p.download * 100) / peak : 0;
              return (
                <button
                  type="button"
                  key={p.day}
                  aria-label={`${p.day} ${formatBytes(visibleValue(p))}`}
                  aria-pressed={idx === activeIndex}
                  className="flex h-full min-w-0 flex-1 flex-col justify-end overflow-hidden rounded-t bg-subtle/40 hover:bg-brand-soft aria-pressed:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand cursor-pointer"
                  onPointerEnter={() => setSelectedIdx(idx)}
                  onFocus={() => setSelectedIdx(idx)}
                  onClick={() => setSelectedIdx(idx)}
                >
                  {showUpload && <span className="w-full bg-success" style={{ height: `${upH}%` }} />}
                  {showDownload && <span className="w-full bg-brand" style={{ height: `${downH}%` }} />}
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-2 flex justify-between text-xs text-secondary tabular-nums">
          {[0, Math.floor(days / 2), days - 1].map((i) => (
            <span key={i}>{points[i]!.day.slice(5)}</span>
          ))}
        </div>
      </div>
    </Card>
  );
}
