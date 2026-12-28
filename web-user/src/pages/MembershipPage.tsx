import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Flame, Gift, Sparkles, Trophy } from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiRequestError, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { QueryFailure } from '@/components/QueryFailure';
import { Button } from '@/components/ui/button';
import { Card, SegmentedControl } from '@/components/ui/controls';
import { Modal } from '@/components/ui/dialog';
import { formatCents } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';
import { useToast } from '@/providers/toast';
import './MembershipPage.css';

type Tier = Schemas['MemberTier'];
type Prize = Schemas['PublicPrize'];
type CheckinResult = Schemas['CheckinResult'];
type GameMode = 'wheel' | 'scratch';

const WHEEL_COLORS = ['#ff6b6b', '#ffb347', '#ffd93d', '#6bcb77', '#4d96ff', '#9b5de5', '#f15bb5', '#00bbf9'];
const WHEEL_INK = ['#ffffff', '#4a2100', '#4a2f00', '#0a3a18', '#ffffff', '#ffffff', '#ffffff', '#002c42'];
const REDUCED_MOTION =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function zhe(pct: number): string {
  const v = 100 - pct;
  return v % 10 === 0 ? String(v / 10) : String(v);
}

// =============================================================================
// Tier badge: hand-drawn SVG emblem per icon key, tinted by the tier colour.
// =============================================================================

const ICON_PATHS: Record<string, string> = {
  seed: 'M32 46c0-10 6-17 14-19-1 9-6 16-14 19Zm0 0c0-9-5-15-12-17 1 8 5 14 12 17Zm0 0v-9',
  leaf: 'M20 44c0-14 10-24 26-26-1 16-11 26-26 26Zm0 0 14-14',
  star: 'm32 17 4.4 9 9.9 1.4-7.2 7 1.7 9.9L32 39.6l-8.8 4.7 1.7-9.9-7.2-7 9.9-1.4L32 17Z',
  crown: 'M18 42h28l3-18-10 7-7-12-7 12-10-7 3 18Zm0 4h28',
  gem: 'M22 22h20l6 8-16 18-16-18 6-8Zm-6 8h32M28 22l-2 8 6 18 6-18-2-8',
  rocket: 'M32 16c7 5 10 13 8 22h-16c-2-9 1-17 8-22Zm-8 22-5 6 7-1m14-5 5 6-7-1m-6-14a3 3 0 1 0 0 .1',
  flame: 'M32 48c-7 0-12-5-12-11 0-8 8-11 8-20 5 3 9 8 9 13 2-2 3-4 3-7 4 4 4 10 4 14 0 6-5 11-12 11Z',
  trophy: 'M24 18h16v8a8 8 0 0 1-16 0v-8Zm0 3h-5c0 5 2 8 5 8m16-8h5c0 5-2 8-5 8M32 34v7m-6 4h12',
};

function TierBadge({ tier, size = 64, dim = false }: { tier: Pick<Tier, 'color' | 'icon' | 'name'>; size?: number; dim?: boolean }) {
  const gid = `tb-${tier.icon}-${tier.color.replace('#', '')}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={tier.name}
      className={cn('mb-badge', dim && 'mb-badge-dim')}
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="0.35" stopColor={tier.color} />
          <stop offset="1" stopColor={tier.color} stopOpacity="0.75" />
        </linearGradient>
      </defs>
      <path
        d="M32 3 56 15v20c0 13-10 22-24 26C18 57 8 48 8 35V15L32 3Z"
        fill={`url(#${gid})`}
        stroke="rgba(255,255,255,0.7)"
        strokeWidth="1.5"
      />
      <path
        d={ICON_PATHS[tier.icon] ?? ICON_PATHS.star}
        fill="none"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// =============================================================================
// Confetti burst (canvas, no dependency). Skipped when reduced motion is requested.
// =============================================================================

function burstConfetti(colors: string[] = WHEEL_COLORS) {
  if (REDUCED_MOTION || typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.className = 'mb-confetti';
  document.body.appendChild(canvas);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.scale(dpr, dpr);
  const parts = Array.from({ length: 160 }, () => ({
    x: window.innerWidth / 2,
    y: window.innerHeight * 0.42,
    vx: (Math.random() - 0.5) * 16,
    vy: -Math.random() * 15 - 5,
    r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.35,
    w: 6 + Math.random() * 6,
    h: 8 + Math.random() * 8,
    c: colors[Math.floor(Math.random() * colors.length)] ?? '#ffd93d',
  }));
  const start = performance.now();
  const tick = (now: number) => {
    const elapsed = now - start;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const p of parts) {
      p.vy += 0.38;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - elapsed / 2600);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
      ctx.restore();
    }
    if (elapsed < 2600) requestAnimationFrame(tick);
    else canvas.remove();
  };
  requestAnimationFrame(tick);
}

// =============================================================================
// Lucky wheel
// =============================================================================

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function LuckyWheel({
  prizes,
  disabled,
  stamp,
  onDraw,
}: {
  prizes: Prize[];
  disabled: boolean;
  stamp?: string;
  onDraw: () => Promise<CheckinResult | null>;
}) {
  const { t } = useI18n();
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const slice = 360 / Math.max(1, prizes.length);

  const spin = async () => {
    if (spinning || disabled) return;
    setSpinning(true);
    // Start a slow free spin while the server draws the prize.
    setRotation((r) => r + 40);
    const result = await onDraw();
    if (!result) {
      setSpinning(false);
      return;
    }
    setRotation((current) => {
      const jitter = (Math.random() - 0.5) * slice * 0.55;
      const target = (360 - result.prize_index * slice + jitter + 360) % 360;
      const base = current - (current % 360);
      return base + 360 * (REDUCED_MOTION ? 1 : 6) + target;
    });
  };

  return (
    <div className="mb-wheel-wrap">
      <div className="mb-wheel-pointer" aria-hidden="true" />
      <div
        className={cn('mb-wheel', spinning && 'is-spinning')}
        style={{ transform: `rotate(${rotation}deg)` }}
        onTransitionEnd={() => setSpinning(false)}
      >
        <svg viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="99" fill="#1f2a44" />
          {prizes.map((p, i) => {
            const a0 = i * slice - slice / 2;
            const a1 = i * slice + slice / 2;
            const [x0, y0] = polar(100, 100, 92, a0);
            const [x1, y1] = polar(100, 100, 92, a1);
            const large = slice > 180 ? 1 : 0;
            const [tx, ty] = polar(100, 100, 62, i * slice);
            return (
              <g key={`${p.label}-${i}`}>
                <path
                  d={`M100 100 L${x0} ${y0} A92 92 0 ${large} 1 ${x1} ${y1} Z`}
                  fill={WHEEL_COLORS[i % WHEEL_COLORS.length]}
                  stroke="#fff"
                  strokeOpacity="0.55"
                  strokeWidth="1"
                />
                <g transform={`rotate(${i * slice} ${tx} ${ty})`}>
                  <text
                    x={tx}
                    y={ty - 3}
                    textAnchor="middle"
                    fill={WHEEL_INK[i % WHEEL_INK.length]}
                    className={cn(
                      'mb-wheel-points',
                      WHEEL_INK[i % WHEEL_INK.length] !== '#ffffff' && 'is-dark',
                    )}
                  >
                    +{p.points}
                  </text>
                  <text
                    x={tx}
                    y={ty + 10}
                    textAnchor="middle"
                    fill={WHEEL_INK[i % WHEEL_INK.length]}
                    className="mb-wheel-label"
                  >
                    {p.label}
                  </text>
                </g>
              </g>
            );
          })}
          {Array.from({ length: 24 }, (_, i) => {
            const [bx, by] = polar(100, 100, 96, i * 15);
            return <circle key={i} cx={bx} cy={by} r="2" className={cn('mb-bulb', i % 2 === 0 && 'mb-bulb-alt')} />;
          })}
        </svg>
      </div>
      <button
        type="button"
        className="mb-wheel-hub"
        disabled={disabled || spinning}
        onClick={() => void spin()}
        aria-label={t('member.spin')}
      >
        {spinning ? '···' : t('member.spinShort')}
      </button>
      {stamp && <div className="mb-stamp">{stamp}</div>}
    </div>
  );
}

// =============================================================================
// Scratch card
// =============================================================================

function ScratchCard({
  disabled,
  stamp,
  onDraw,
  onRevealed,
}: {
  disabled: boolean;
  stamp?: string;
  onDraw: () => Promise<CheckinResult | null>;
  onRevealed: () => void;
}) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [revealed, setRevealed] = useState(false);
  const drawing = useRef(false);
  const requested = useRef(false);
  const moves = useRef(0);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    const g = ctx.createLinearGradient(0, 0, rect.width, rect.height);
    g.addColorStop(0, '#c9ced6');
    g.addColorStop(0.5, '#f4f6f9');
    g.addColorStop(1, '#a9b0bb');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, rect.width, rect.height);
    ctx.save();
    ctx.translate(rect.width / 2, rect.height / 2);
    ctx.rotate(-Math.PI / 5);
    ctx.fillStyle = 'rgba(90,100,120,0.12)';
    for (let x = -rect.width; x < rect.width; x += 14) {
      ctx.fillRect(x, -rect.width, 4, rect.width * 2);
    }
    ctx.restore();
    ctx.fillStyle = '#5b6474';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t('member.scratchHint'), rect.width / 2, rect.height / 2 + 6);
  }, [t]);

  useEffect(() => {
    if (!disabled) paint();
  }, [disabled, paint]);

  const scratchAt = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(e.clientX - rect.left, e.clientY - rect.top, 20, 0, Math.PI * 2);
    ctx.fill();
    moves.current += 1;
    if (moves.current % 8 === 0) checkCleared();
  };

  const checkCleared = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !result || revealed) return;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let clear = 0;
    let total = 0;
    for (let i = 3; i < data.length; i += 64) {
      total += 1;
      if ((data[i] ?? 255) < 40) clear += 1;
    }
    if (clear / total > 0.45) {
      setRevealed(true);
      burstConfetti();
      onRevealed();
    }
  };

  const begin = async (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (disabled || revealed) return;
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!requested.current) {
      requested.current = true;
      const r = await onDraw();
      if (r) setResult(r);
      else {
        requested.current = false;
        drawing.current = false;
        paint();
        return;
      }
    }
    scratchAt(e);
  };

  return (
    <div className="mb-scratch">
      <div className="mb-scratch-prize" aria-live="polite">
        {result ? (
          <>
            <span className="mb-scratch-points">+{result.points}</span>
            <span>{result.label}</span>
          </>
        ) : disabled ? null : (
          <span className="text-secondary">{t('member.scratchWaiting')}</span>
        )}
      </div>
      {!disabled && (
        <canvas
          ref={canvasRef}
          className={cn('mb-scratch-cover', revealed && 'is-revealed')}
          onPointerDown={(e) => void begin(e)}
          onPointerMove={(e) => drawing.current && result && scratchAt(e)}
          onPointerUp={() => {
            drawing.current = false;
            checkCleared();
          }}
          aria-label={t('member.scratchHint')}
          role="img"
        />
      )}
      {stamp && <div className="mb-stamp">{stamp}</div>}
    </div>
  );
}

// =============================================================================
// Check-in calendar wall
// =============================================================================

function CheckinCalendar({ today, days }: { today: string; days: Schemas['CheckinDay'][] }) {
  const { t, locale } = useI18n();
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const byDay = new Map(days.map((x) => [Number(x.checkin_date.slice(8, 10)), x.points]));
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i))),
  );
  const title = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(first);
  return (
    <div>
      <div className="mb-cal-head">
        <h3 className="font-semibold text-foreground">{title}</h3>
        <span className="text-sm text-secondary">{t('member.calendarCount', { n: days.length })}</span>
      </div>
      <div className="mb-cal" role="grid" aria-label={title}>
        {weekdays.map((w, i) => (
          <span key={`w${i}`} className="mb-cal-w">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`l${i}`} />
        ))}
        {Array.from({ length: count }, (_, i) => {
          const day = i + 1;
          const pts = byDay.get(day);
          return (
            <span
              key={day}
              role="gridcell"
              className={cn('mb-cal-d', pts !== undefined && 'is-done', day === d && 'is-today', day > d && 'is-future')}
              title={pts !== undefined ? `+${pts}` : undefined}
            >
              <span className="mb-cal-n">{day}</span>
              {pts !== undefined && <span className="mb-cal-p">+{pts}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}

// =============================================================================
// Page
// =============================================================================

export function MembershipPage() {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<GameMode>('wheel');
  const [won, setWon] = useState<CheckinResult | null>(null);
  const pending = useRef<CheckinResult | null>(null);

  const overview = useQuery({
    queryKey: ['user', 'member', 'overview'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/member/overview')),
  });
  const board = useQuery({
    queryKey: ['user', 'member', 'leaderboard'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/member/leaderboard')),
    staleTime: 30_000,
  });
  const comm = useQuery({
    queryKey: ['user', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/comm/config')),
    staleTime: 120_000,
  });
  const symbol = comm.data?.currency_symbol || '¥';

  const checkin = useMutation({
    mutationFn: async (m: GameMode) =>
      unwrapEnvelope(await apiClient.POST('/api/v1/user/member/checkin', { body: { mode: m } })),
  });

  const draw = useCallback(async (): Promise<CheckinResult | null> => {
    try {
      const r = await checkin.mutateAsync(mode);
      pending.current = r;
      return r;
    } catch (err) {
      toast.error(err instanceof ApiRequestError ? t(err.message) : t('Request failed, please try again later'));
      void queryClient.invalidateQueries({ queryKey: ['user', 'member'] });
      return null;
    }
  }, [checkin, mode, queryClient, t, toast]);

  const finish = useCallback(() => {
    const r = pending.current;
    if (!r) return;
    pending.current = null;
    setWon(r);
    burstConfetti();
  }, []);

  const closeWin = () => {
    setWon(null);
    void queryClient.invalidateQueries({ queryKey: ['user', 'member'] });
  };

  const data = overview.data;
  const progress = useMemo(() => {
    if (!data?.next_tier) return 100;
    const from = data.tier?.min_spend ?? 0;
    const span = Math.max(1, data.next_tier.min_spend - from);
    return Math.min(100, Math.max(2, ((data.spend_12m - from) / span) * 100));
  }, [data]);

  if (overview.isError && !data) return <QueryFailure query={overview} />;
  if (!data) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="mb-hero mb-skeleton" />
        <div className="mb-skeleton h-72 rounded-3xl" />
      </div>
    );
  }

  const tier = data.tier;
  const tierColor = tier?.color ?? '#64748b';
  const doneStamp = data.checked_in_today
    ? t('member.doneStamp', { n: data.today_points ?? 0 })
    : undefined;
  const busy = checkin.isPending;

  return (
    <div className="mb-page space-y-6" style={{ '--tier': tierColor } as CSSProperties}>
      <title>{t('nav.membership')}</title>

      {/* Tier hero */}
      <section className="mb-hero" aria-labelledby="mb-tier-name">
        <div className="mb-hero-glow" aria-hidden="true" />
        <div className="mb-hero-main">
          {tier && <TierBadge tier={tier} size={92} />}
          <div className="min-w-0">
            <p className="mb-hero-sub">{t('member.currentTier')}</p>
            <h1 id="mb-tier-name" className="mb-hero-title">
              {tier?.name ?? t('member.noTier')}
            </h1>
            {tier?.perks && <p className="mb-hero-perks">{tier.perks}</p>}
          </div>
        </div>
        <div className="mb-hero-progress">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span>
              {t('member.spend12m')}{' '}
              <strong className="tabular-nums">{formatCents(data.spend_12m, symbol)}</strong>
            </span>
            {data.next_tier ? (
              <span className="text-sm">
                {t('member.toNext', {
                  amount: formatCents(data.next_tier.min_spend - data.spend_12m, symbol),
                  name: data.next_tier.name,
                })}
              </span>
            ) : (
              <span className="text-sm">{t('member.maxTier')}</span>
            )}
          </div>
          <div className="mb-bar" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
            <span className="mb-bar-fill" style={{ width: `${progress}%` }} />
          </div>
          {data.expiring_30d > 0 && (
            <p className="mb-hero-warn">{t('member.expiring', { amount: formatCents(data.expiring_30d, symbol) })}</p>
          )}
        </div>
        {!data.enabled && <p className="mb-hero-warn">{t('member.disabled')}</p>}
      </section>

      {/* Tier ladder */}
      <section aria-labelledby="mb-ladder" className="space-y-3">
        <h2 id="mb-ladder" className="text-lg font-bold text-foreground">
          {t('member.ladderTitle')}
        </h2>
        <div className="mb-ladder">
          {data.tiers.map((x) => {
            const reached = data.spend_12m >= x.min_spend;
            const current = tier?.id === x.id;
            return (
              <div
                key={x.id}
                className={cn('mb-step', reached && 'is-reached', current && 'is-current')}
                style={{ '--step': x.color } as CSSProperties}
              >
                <TierBadge tier={x} size={current ? 58 : 46} dim={!reached} />
                <h3 className="font-semibold text-foreground">{x.name}</h3>
                <p className="text-sm text-secondary tabular-nums">
                  {x.min_spend === 0 ? t('member.entry') : t('member.threshold', { amount: formatCents(x.min_spend, symbol) })}
                </p>
                <p className="mb-step-perk">
                  {x.discount_pct > 0 ? t('member.discount', { zhe: zhe(x.discount_pct), pct: x.discount_pct }) : t('member.noDiscount')}
                </p>
                {x.renewal_bonus_gb > 0 && (
                  <p className="mb-step-perk">{t('member.bonus', { gb: x.renewal_bonus_gb })}</p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Check-in */}
      {data.enabled && (
        <section aria-labelledby="mb-checkin" className="mb-checkin">
          <Card className="mb-game rounded-3xl p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="mb-checkin" className="text-lg font-bold text-foreground">
                  {t('member.checkinTitle')}
                </h2>
                <p className="text-sm text-secondary">{t('member.checkinDesc')}</p>
              </div>
              <SegmentedControl
                aria-label={t('member.mode')}
                items={[
                  { value: 'wheel', label: t('member.modeWheel') },
                  { value: 'scratch', label: t('member.modeScratch') },
                ]}
                value={mode}
                onValueChange={setMode}
              />
            </div>
            <div className="mb-game-stage">
              {mode === 'wheel' ? (
                <LuckyWheel
                  key="wheel"
                  prizes={data.prizes}
                  disabled={data.checked_in_today || busy || !!won}
                  stamp={doneStamp}
                  onDraw={async () => {
                    const r = await draw();
                    if (r) window.setTimeout(finish, REDUCED_MOTION ? 400 : 4400);
                    return r;
                  }}
                />
              ) : (
                <ScratchCard key="scratch" disabled={data.checked_in_today} stamp={doneStamp} onDraw={draw} onRevealed={finish} />
              )}
            </div>
            <ul className="mb-prizes" aria-label={t('member.prizePool')}>
              {data.prizes.map((p, i) => (
                <li key={`${p.label}-${i}`} style={{ '--chip': WHEEL_COLORS[i % WHEEL_COLORS.length] } as CSSProperties}>
                  <span className="mb-prize-dot" aria-hidden="true" />
                  <span className="font-semibold tabular-nums">+{p.points}</span>
                  <span className="text-secondary">{p.label}</span>
                  <span className="ml-auto text-secondary tabular-nums">{(p.chance_bps / 100).toFixed(p.chance_bps % 100 ? 1 : 0)}%</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card className="rounded-3xl p-5 sm:p-7 space-y-5">
            <div className="mb-stats">
              <div>
                <Flame className="mb-stat-icon text-[#ff7a45]" aria-hidden="true" />
                <strong className="tabular-nums">{data.streak}</strong>
                <span>{t('member.streak')}</span>
              </div>
              <div>
                <Sparkles className="mb-stat-icon text-[#f5b301]" aria-hidden="true" />
                <strong className="tabular-nums">{data.points}</strong>
                <span>{t('member.points')}</span>
              </div>
              <div>
                <Trophy className="mb-stat-icon text-[#8b5cf6]" aria-hidden="true" />
                <strong className="tabular-nums">{data.rank ?? '—'}</strong>
                <span>{t('member.rank')}</span>
              </div>
            </div>
            <CheckinCalendar today={data.today} days={data.month_checkins} />
            <p className="text-sm text-secondary">
              {t('member.bestStreak', { n: data.best_streak })} · {t('member.totalCheckins', { n: data.total_checkins })}
            </p>
          </Card>
        </section>
      )}

      {/* Leaderboard + rewards */}
      <section className="mb-bottom">
        <Card className="rounded-3xl p-5 sm:p-7" aria-labelledby="mb-board">
          <h2 id="mb-board" className="text-lg font-bold text-foreground">
            {t('member.leaderboard')}
          </h2>
          <p className="text-sm text-secondary">{t('member.leaderboardDesc')}</p>
          {board.isError && !board.data ? (
            <QueryFailure query={board} />
          ) : !board.data ? (
            <div className="mb-skeleton mt-4 h-56 rounded-2xl" />
          ) : board.data.entries.length === 0 ? (
            <p className="py-10 text-center text-sm text-secondary">{t('member.boardEmpty')}</p>
          ) : (
            <>
              <div className="mb-podium">
                {[1, 0, 2].map((idx) => {
                  const e = board.data.entries[idx];
                  if (!e) return <div key={idx} />;
                  return (
                    <div key={idx} className={cn('mb-podium-col', `place-${idx + 1}`, e.is_me && 'is-me')}>
                      {idx === 0 && <span className="mb-crown" aria-hidden="true">👑</span>}
                      <span className="mb-podium-name">{e.name}</span>
                      <span className="text-sm text-secondary">{e.tier_name}</span>
                      <div className="mb-podium-block">
                        <strong>{e.rank}</strong>
                        <span className="tabular-nums">{e.points}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <ol className="mb-board">
                {board.data.entries.slice(3).map((e) => (
                  <li key={`${e.rank}-${e.name}`} className={cn(e.is_me && 'is-me')}>
                    <span className="mb-board-rank tabular-nums">{e.rank}</span>
                    <span className="mb-board-dot" style={{ background: e.tier_color ?? '#94a3b8' }} aria-hidden="true" />
                    <span className="min-w-0 truncate">{e.name}</span>
                    <span className="text-sm text-secondary">{e.tier_name}</span>
                    <span className="ml-auto font-semibold tabular-nums">{e.points}</span>
                  </li>
                ))}
              </ol>
              {board.data.my_rank && board.data.my_rank > board.data.entries.length && (
                <p className="mb-board-me">
                  {t('member.myRank', { rank: board.data.my_rank, points: board.data.my_points })}
                </p>
              )}
            </>
          )}
        </Card>

        <Card className="rounded-3xl p-5 sm:p-7" aria-labelledby="mb-rewards">
          <h2 id="mb-rewards" className="text-lg font-bold text-foreground">
            {t('member.rewardsTitle')}
          </h2>
          {tier && tier.renewal_bonus_gb > 0 ? (
            <p className="text-sm text-secondary">{t('member.rewardsDesc', { gb: tier.renewal_bonus_gb })}</p>
          ) : (
            <p className="text-sm text-secondary">{t('member.rewardsLocked')}</p>
          )}
          {data.rewards.length === 0 ? (
            <div className="mb-gift-empty">
              <Gift className="h-10 w-10" aria-hidden="true" />
              <Button asChild>
                <Link to="/plans" search={{ action: 'renew' }}>
                  {t('plan.renew')}
                </Link>
              </Button>
            </div>
          ) : (
            <ul className="mb-rewards">
              {data.rewards.map((r) => (
                <li key={r.trade_no}>
                  <span className="mb-gift" aria-hidden="true">🎁</span>
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground">+{r.bonus_gb} GB</p>
                    <p className="truncate text-sm text-secondary">
                      {r.tier_name} · {new Date(r.created_at).toLocaleDateString()}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>

      <Modal open={!!won} onOpenChange={(open) => !open && closeWin()} width="sm" title={t('member.winTitle')}>
        {won && (
          <div className="mb-win">
            <span className="mb-win-points">+{won.points}</span>
            <p className="font-semibold text-foreground">{won.label}</p>
            <p className="text-sm text-secondary">
              {t('member.winDetail', { streak: won.streak, total: won.total_points })}
            </p>
            <Button type="button" className="w-full" onClick={closeWin}>
              {t('member.winOk')}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
