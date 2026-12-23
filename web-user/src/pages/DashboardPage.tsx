import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Glass } from 'glisse';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bell,
  Check,
  ChevronRight,
  Columns2,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  GripVertical,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  QrCode,
  Receipt,
  RotateCcw,
  Users,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { apiClient, type Schemas, unwrapEnvelope, unwrapRaw } from '@/api/client';
import { CLIENT_APPS, PLATFORM_CLIENTS } from '@/components/landing/clients';
import { NodeStatusMap } from '@/components/NodeStatusMap';
import { QueryFailure } from '@/components/QueryFailure';
import { TrafficRingGauge } from '@/components/TrafficRingGauge';
import { TrafficTrend } from '@/components/TrafficTrend';
import { Button } from '@/components/ui/button';
import {
  Card,
  ContextMenu,
  Progress,
  type ProgressTone,
  SegmentedControl,
  Switch,
} from '@/components/ui/controls';
import { Modal } from '@/components/ui/dialog';
import { QuotaCardSkeleton, StatStripSkeleton, TableRowsSkeleton } from '@/components/ui/skeleton';
import {
  buildClientSchemeUrl,
  type ClientSchemeTarget,
  formatBytes,
  formatDate,
} from '@/lib/format';
import { subscriptionActions } from '@/lib/subscription';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';
import { useToast } from '@/providers/toast';

import { OPEN_DASHBOARD_CUSTOMIZER_EVENT } from '@/components/layout/TopControls';

const SEEN_NOTICE_STORAGE_KEY = 'xboard_seen_notice_id';
const BENTO_LAYOUT_STORAGE_KEY = 'xboard_dashboard_layout_v1';

type BentoWidgetId =
  | 'quota'
  | 'launchpad'
  | 'stats'
  | 'trend'
  | 'nodemap'
  | 'announcements'
  | 'traffic_log';

type BentoColSpan = 5 | 6 | 7 | 12;

interface BentoWidgetConfig {
  id: BentoWidgetId;
  visible: boolean;
  cols: BentoColSpan;
}

const DEFAULT_BENTO_LAYOUT: readonly BentoWidgetConfig[] = [
  { id: 'quota', visible: true, cols: 7 },
  { id: 'launchpad', visible: true, cols: 5 },
  { id: 'stats', visible: true, cols: 12 },
  { id: 'trend', visible: true, cols: 12 },
  { id: 'nodemap', visible: true, cols: 12 },
  { id: 'announcements', visible: true, cols: 5 },
  { id: 'traffic_log', visible: true, cols: 7 },
];

function loadBentoLayout(): BentoWidgetConfig[] {
  if (typeof window === 'undefined') return [...DEFAULT_BENTO_LAYOUT];
  try {
    const raw = window.localStorage.getItem(BENTO_LAYOUT_STORAGE_KEY);
    if (!raw) return [...DEFAULT_BENTO_LAYOUT];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_BENTO_LAYOUT];
    const validIds = new Set<BentoWidgetId>(DEFAULT_BENTO_LAYOUT.map((w) => w.id));
    const seen = new Set<BentoWidgetId>();
    const result: BentoWidgetConfig[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Partial<BentoWidgetConfig>;
      if (!obj.id || !validIds.has(obj.id) || seen.has(obj.id)) continue;
      const cols: BentoColSpan =
        obj.cols === 5 || obj.cols === 6 || obj.cols === 7 || obj.cols === 12 ? obj.cols : 12;
      seen.add(obj.id);
      result.push({
        id: obj.id,
        visible: typeof obj.visible === 'boolean' ? obj.visible : true,
        cols,
      });
    }
    for (const def of DEFAULT_BENTO_LAYOUT) {
      if (!seen.has(def.id)) {
        result.push({ ...def });
      }
    }
    return result;
  } catch {
    return [...DEFAULT_BENTO_LAYOUT];
  }
}

function colSpanClass(cols: BentoColSpan): string {
  switch (cols) {
    case 5:
      return 'lg:col-span-5';
    case 6:
      return 'lg:col-span-6';
    case 7:
      return 'lg:col-span-7';
    case 12:
      return 'lg:col-span-12';
  }
}

type PlatformKey = 'windows' | 'macos' | 'ios' | 'android' | 'linux';

function detectVisitorPlatform(): PlatformKey {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  if (/macintosh|mac os x/.test(ua)) return 'macos';
  if (/linux/.test(ua)) return 'linux';
  return 'windows';
}

type ClientAppKey = keyof typeof CLIENT_APPS;

const CLIENT_SCHEME_BY_APP: Partial<Record<ClientAppKey, ClientSchemeTarget>> = {
  clashVergeRev: 'mihomo',
  clashParty: 'mihomo',
  mihomo: 'mihomo',
  clashMetaAndroid: 'mihomo',
  singBox: 'singbox',
  shadowrocket: 'shadowrocket',
  surge: 'surge',
  quantumultX: 'quantumultx',
};

function buildExtendedClientImportUrl(
  clientKey: ClientAppKey,
  subscribeUrl: string,
  appName = 'Xboard',
): string | null {
  const mapped = CLIENT_SCHEME_BY_APP[clientKey];
  if (mapped) {
    return buildClientSchemeUrl(mapped, subscribeUrl, appName);
  }
  const encodedName = encodeURIComponent(appName);
  const withFlag = (flag: string) =>
    `${subscribeUrl}${subscribeUrl.includes('?') ? '&' : '?'}flag=${encodeURIComponent(flag)}`;
  if (clientKey === 'stash') {
    return `stash://install-config?url=${encodeURIComponent(withFlag('stash'))}&name=${encodedName}`;
  }
  if (clientKey === 'loon') {
    return `loon://import?nodelist=${encodeURIComponent(withFlag('loon'))}`;
  }
  return null;
}

export function DashboardPage() {
  const { t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();

  const [copiedSub, setCopiedSub] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [activeNotice, setActiveNotice] = useState<Schemas['NoticeDto'] | null>(null);

  const [layout, setLayout] = useState<BentoWidgetConfig[]>(loadBentoLayout);
  const [isCustomizing, setIsCustomizing] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const detectedPlatform = useMemo(detectVisitorPlatform, []);
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformKey>(detectedPlatform);

  useEffect(() => {
    const onOpenCustomizer = () => setIsCustomizing(true);
    window.addEventListener(OPEN_DASHBOARD_CUSTOMIZER_EVENT, onOpenCustomizer);
    return () => window.removeEventListener(OPEN_DASHBOARD_CUSTOMIZER_EVENT, onOpenCustomizer);
  }, []);

  const persistLayout = useCallback((next: BentoWidgetConfig[]) => {
    setLayout(next);
    try {
      window.localStorage.setItem(BENTO_LAYOUT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota error
    }
  }, []);

  const subQuery = useQuery({
    queryKey: ['user', 'subscribe'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/getSubscribe')),
  });

  const statQuery = useQuery({
    queryKey: ['user', 'stat'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/getStat')),
  });

  const noticesQuery = useQuery({
    queryKey: ['user', 'notices'],
    queryFn: async () => unwrapRaw(await apiClient.GET('/api/v1/user/notice/fetch')),
  });

  const trafficQuery = useQuery({
    queryKey: ['user', 'traffic-log'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/stat/getTrafficLog')),
  });

  const nodesQuery = useQuery({
    queryKey: ['user', 'nodes'],
    queryFn: async () => unwrapRaw(await apiClient.GET('/api/v1/user/server/fetch')),
    staleTime: 60_000,
  });

  const guestConfig = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 300_000,
  }).data;

  const appName = guestConfig?.app_name || 'Xboard';
  const notices = Array.isArray(noticesQuery.data?.data) ? noticesQuery.data.data : [];
  const nodes = Array.isArray(nodesQuery.data?.data) ? nodesQuery.data.data : [];

  // Auto-popup unread latest announcement once per notice ID
  useEffect(() => {
    const latest = notices[0];
    if (!latest) return;
    try {
      const seenId = window.localStorage.getItem(SEEN_NOTICE_STORAGE_KEY);
      if (seenId !== String(latest.id)) {
        setActiveNotice(latest);
        window.localStorage.setItem(SEEN_NOTICE_STORAGE_KEY, String(latest.id));
      }
    } catch {
      // ignore storage failure
    }
  }, [notices]);

  const handleCopySubUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSub(true);
      toast.success(t('common.copied'));
      window.setTimeout(() => setCopiedSub(false), 2000);
    } catch {
      toast.error(t('Request failed, please try again later'));
    }
  };

  const sub = subQuery.data;
  const { canReset, canRenew } = subscriptionActions(sub);
  const hasPlan = Boolean(sub?.plan_id);
  const usedBytes = sub ? sub.u + sub.d : 0;
  const totalBytes = sub?.transfer_enable ?? 0;
  const usedPercent = totalBytes > 0 ? Math.min(100, (usedBytes / totalBytes) * 100) : 0;

  const progressTone: ProgressTone =
    usedPercent >= 92 ? 'danger' : usedPercent >= 78 ? 'warning' : 'brand';

  const pendingOrders = statQuery.data?.[0] ?? 0;
  const openTickets = statQuery.data?.[1] ?? 0;
  const invitedUsers = statQuery.data?.[2] ?? 0;

  const trafficLogs = useMemo(
    () => (Array.isArray(trafficQuery.data) ? trafficQuery.data.slice(0, 10) : []),
    [trafficQuery.data],
  );
  const { maxDailyTraffic, avgDailyTraffic } = useMemo(() => {
    let peak = 1;
    let sumAll = 0;
    for (const item of trafficLogs) {
      const sum = item.u + item.d;
      sumAll += sum;
      if (sum > peak) peak = sum;
    }
    const avg = trafficLogs.length > 0 ? sumAll / trafficLogs.length : 0;
    return { maxDailyTraffic: peak, avgDailyTraffic: avg };
  }, [trafficLogs]);

  const platformGroup = useMemo(
    () =>
      PLATFORM_CLIENTS.find((p) => p.value === selectedPlatform) ?? PLATFORM_CLIENTS[0]!,
    [selectedPlatform],
  );

  const widgetLabels: Record<BentoWidgetId, string> = {
    quota: t('dash.widgetQuota'),
    launchpad: t('dash.quickImport'),
    stats: t('dash.widgetStats'),
    trend: t('traffic.title'),
    nodemap: t('node.mapTitle'),
    announcements: t('dash.announcements'),
    traffic_log: t('dash.trafficLogTitle'),
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= layout.length) return;
    const next = [...layout];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    persistLayout(next);
  };

  const toggleWidgetVisible = (id: BentoWidgetId, checked: boolean) => {
    const visibleCount = layout.filter((w) => w.visible).length;
    if (!checked && visibleCount <= 1) return;
    persistLayout(layout.map((w) => (w.id === id ? { ...w, visible: checked } : w)));
  };

  const toggleWidgetWidth = (id: BentoWidgetId) => {
    persistLayout(
      layout.map((w) => {
        if (w.id !== id) return w;
        const nextCols: BentoColSpan = w.cols === 12 ? 6 : 12;
        return { ...w, cols: nextCols };
      }),
    );
  };

  const resetLayout = () => {
    persistLayout([...DEFAULT_BENTO_LAYOUT]);
    toast.success(t('dash.layoutResetDone'));
  };

  const renderWidget = (widget: BentoWidgetConfig) => {
    switch (widget.id) {
      case 'quota': {
        if (!hasPlan || !sub) return null;
        return (
          <Card
            role="region"
            aria-labelledby="dash-current-plan"
            className={cn(
              'relative overflow-hidden rounded-2xl p-6 sm:p-7 h-full flex flex-col justify-between gap-6',
              isCustomizing && 'xb-bento-editing',
            )}
          >
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-brand/[0.06] to-transparent"
              aria-hidden="true"
            />

            <div className="relative flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-secondary">{t('dash.currentPlan')}</p>
                <h2 id="dash-current-plan" className="mt-1 text-2xl font-bold text-foreground">
                  {sub.plan?.name ?? `#${sub.plan_id}`}
                </h2>
              </div>
              <div className="text-start sm:text-end">
                <p className="text-xs font-medium text-secondary">{t('dash.expireAt')}</p>
                <p className="mt-1 text-sm font-semibold text-foreground tabular-nums">
                  {sub.expired_at ? formatDate(sub.expired_at) : t('dash.permanent')}
                </p>
                {sub.reset_day !== null && sub.reset_day !== undefined && sub.reset_day > 0 && (
                  <p className="mt-0.5 text-xs font-medium text-brand tabular-nums">
                    {t('dash.resetInDays', { days: sub.reset_day })}
                  </p>
                )}
              </div>
            </div>

            <div className="relative space-y-4">
              <TrafficRingGauge
                uploadBytes={sub.u}
                downloadBytes={sub.d}
                totalBytes={totalBytes}
                resetDays={sub.reset_day}
                avgDailyBytes={avgDailyTraffic}
              />

              <Progress
                value={usedPercent}
                tone={progressTone}
                aria-label={t('dash.usedTraffic', {
                  used: formatBytes(usedBytes),
                  total: formatBytes(totalBytes),
                })}
              />
            </div>

            <div className="relative grid grid-cols-2 gap-4 border-t border-border/80 pt-4 text-sm">
              <div>
                <span className="text-xs text-secondary">{t('dash.speedLimit')}</span>
                <p className="mt-0.5 font-semibold text-foreground tabular-nums">
                  {sub.speed_limit ? (
                    <span dir="ltr" className="inline-block">
                      {`${sub.speed_limit} Mbps`}
                    </span>
                  ) : (
                    t('dash.unlimitedSpeed')
                  )}
                </p>
              </div>
              <div>
                <span className="text-xs text-secondary">{t('dash.deviceLimit')}</span>
                <p className="mt-0.5 font-semibold text-foreground tabular-nums">
                  {sub.device_limit ? String(sub.device_limit) : t('dash.unlimitedDevices')}
                </p>
              </div>
            </div>
            {(canReset || canRenew) && (
              <div className="relative flex flex-wrap gap-2">
                {canRenew && (
                  <Button asChild>
                    <Link to="/plans" search={{ action: 'renew' }}>
                      {t('plan.renew')}
                    </Link>
                  </Button>
                )}
                {canReset && (
                  <Button asChild variant="outline">
                    <Link to="/plans" search={{ action: 'reset' }}>
                      {t('plan.reset')}
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </Card>
        );
      }

      case 'launchpad': {
        if (!hasPlan || !sub) return null;
        const withFlag = (flag: string) =>
          `${sub.subscribe_url}${sub.subscribe_url.includes('?') ? '&' : '?'}flag=${flag}`;
        return (
          <Card
            role="region"
            aria-labelledby="dash-quick-import"
            className={cn(
              'rounded-2xl p-6 sm:p-7 h-full flex flex-col justify-between gap-5',
              isCustomizing && 'xb-bento-editing',
            )}
          >
            <div>
              <h2 id="dash-quick-import" className="text-lg font-bold text-foreground">
                {t('dash.quickImport')}
              </h2>
              <p className="mt-1 text-sm text-secondary leading-relaxed">
                {t('dash.quickImportDesc')}
              </p>

              <ContextMenu
                aria-label={t('dash.quickImport')}
                items={[
                  {
                    label: t('dash.copySubLink'),
                    icon: <Copy className="h-4 w-4" />,
                    onSelect: () => void handleCopySubUrl(sub.subscribe_url),
                  },
                  {
                    label: 'Clash Meta URL',
                    icon: <Copy className="h-4 w-4" />,
                    onSelect: () => void handleCopySubUrl(withFlag('meta')),
                  },
                  {
                    label: 'Sing-box URL',
                    icon: <Copy className="h-4 w-4" />,
                    onSelect: () => void handleCopySubUrl(withFlag('sing-box')),
                  },
                  'separator',
                  {
                    label: t('dash.showQrCode'),
                    icon: <QrCode className="h-4 w-4" />,
                    onSelect: () => setQrOpen(true),
                  },
                ]}
              >
                <div className="mt-4 flex items-center gap-2.5">
                  <Button
                    type="button"
                    className="flex-1"
                    icon={copiedSub ? <Check /> : <Copy />}
                    onClick={() => void handleCopySubUrl(sub.subscribe_url)}
                  >
                    {t('dash.copySubLink')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    icon={<QrCode />}
                    onClick={() => setQrOpen(true)}
                  >
                    {t('dash.showQrCode')}
                  </Button>
                </div>
              </ContextMenu>
            </div>

            <div className="space-y-3">
              <SegmentedControl
                size="sm"
                className="w-full"
                aria-label={t('dash.recommendedClients')}
                value={selectedPlatform}
                onValueChange={(v) => setSelectedPlatform(v)}
                items={PLATFORM_CLIENTS.map((p) => {
                  const shortLabel = p.value === 'windows' ? 'Win' : p.label;
                  return {
                    value: p.value as PlatformKey,
                    label: p.value === detectedPlatform ? `${shortLabel}·` : shortLabel,
                  };
                })}
              />

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {platformGroup.clients.map((clientKey) => {
                  const app = CLIENT_APPS[clientKey];
                  const schemeUrl = buildExtendedClientImportUrl(
                    clientKey,
                    sub.subscribe_url,
                    appName,
                  );
                  return (
                    <div
                      key={clientKey}
                      className="group flex items-center justify-between gap-2 rounded-xl bg-subtle/60 px-3 py-2.5 transition-colors duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-brand-soft"
                    >
                      {schemeUrl ? (
                        <a
                          href={schemeUrl}
                          className="flex min-w-0 flex-1 items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-brand"
                        >
                          <img
                            src={app.icon}
                            alt=""
                            className="h-7 w-7 shrink-0 rounded-lg object-contain"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-foreground group-hover:text-brand">
                              {app.name}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {t('dash.importOneClick')}
                            </p>
                          </div>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleCopySubUrl(sub.subscribe_url)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-start cursor-pointer focus-visible:outline-2 focus-visible:outline-brand"
                        >
                          <img
                            src={app.icon}
                            alt=""
                            className="h-7 w-7 shrink-0 rounded-lg object-contain"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-foreground group-hover:text-brand">
                              {app.name}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              {t('dash.copySubLink')}
                            </p>
                          </div>
                        </button>
                      )}

                      <a
                        href={app.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`${app.name} (${t('dash.downloadClient')})`}
                        aria-label={`${app.name} ${t('dash.downloadClient')}`}
                        className="rounded-lg p-1.5 text-muted hover:bg-surface/70 hover:text-brand transition-colors"
                      >
                        {schemeUrl ? (
                          <Download className="h-3.5 w-3.5" />
                        ) : (
                          <ExternalLink className="h-3.5 w-3.5" />
                        )}
                      </a>
                    </div>
                  );
                })}
              </div>
            </div>
          </Card>
        );
      }

      case 'stats': {
        if (statQuery.isError) return <QueryFailure query={statQuery} />;
        if (statQuery.isLoading) return <StatStripSkeleton />;
        return (
          <div
            className={cn(
              'grid grid-cols-1 gap-4 sm:grid-cols-3 rounded-2xl',
              isCustomizing && 'xb-bento-editing p-1',
            )}
          >
            <Link
              to="/orders"
              className="block rounded-[1.25rem] focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Card interactive className="flex items-center justify-between rounded-2xl p-5">
                <div>
                  <p className="text-xs font-medium text-secondary">{t('dash.pendingOrders')}</p>
                  <p className="mt-1.5 font-[var(--font-display)] text-2xl font-bold text-foreground tabular-nums">
                    {pendingOrders}
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Receipt className="h-4.5 w-4.5" />
                </div>
              </Card>
            </Link>

            <Link
              to="/tickets"
              className="block rounded-[1.25rem] focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Card interactive className="flex items-center justify-between rounded-2xl p-5">
                <div>
                  <p className="text-xs font-medium text-secondary">{t('dash.openTickets')}</p>
                  <p className="mt-1.5 font-[var(--font-display)] text-2xl font-bold text-foreground tabular-nums">
                    {openTickets}
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <MessageSquare className="h-4.5 w-4.5" />
                </div>
              </Card>
            </Link>

            <Link
              to="/invites"
              className="block rounded-[1.25rem] focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Card interactive className="flex items-center justify-between rounded-2xl p-5">
                <div>
                  <p className="text-xs font-medium text-secondary">{t('dash.invitedUsers')}</p>
                  <p className="mt-1.5 font-[var(--font-display)] text-2xl font-bold text-foreground tabular-nums">
                    {invitedUsers}
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
                  <Users className="h-4.5 w-4.5" />
                </div>
              </Card>
            </Link>
          </div>
        );
      }

      case 'trend':
        return (
          <div className={cn('rounded-2xl', isCustomizing && 'xb-bento-editing')}>
            <TrafficTrend />
          </div>
        );

      case 'nodemap':
        return (
          <div className={cn('rounded-2xl', isCustomizing && 'xb-bento-editing')}>
            <NodeStatusMap
              nodes={nodes}
              compact
              onSelectRegion={() => {
                void navigate({ to: '/nodes' });
              }}
            />
          </div>
        );

      case 'announcements':
        return (
          <Card
            role="region"
            aria-labelledby="dash-announcements"
            className={cn('rounded-2xl p-6 h-full', isCustomizing && 'xb-bento-editing')}
          >
            <div className="mb-4 flex items-center gap-2.5">
              <Bell className="h-4.5 w-4.5 text-brand" />
              <h2 id="dash-announcements" className="text-base font-bold text-foreground">
                {t('dash.announcements')}
              </h2>
            </div>

            {noticesQuery.isError ? (
              <QueryFailure query={noticesQuery} />
            ) : noticesQuery.isLoading ? (
              <TableRowsSkeleton rows={3} cols={2} />
            ) : notices.length === 0 ? (
              <p className="py-8 text-center text-sm text-secondary">{t('common.empty')}</p>
            ) : (
              <div className="divide-y divide-border/80">
                {notices.map((notice) => (
                  <button
                    key={notice.id}
                    type="button"
                    onClick={() => setActiveNotice(notice)}
                    className="group flex w-full items-center justify-between gap-3 py-3.5 text-start transition-colors duration-150 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground group-hover:text-brand transition-colors duration-150">
                        {notice.title}
                      </p>
                      <p className="mt-1 truncate text-xs text-muted tabular-nums">
                        {formatDate(notice.created_at)}
                        {notice.tags.length > 0 ? ` · ${notice.tags.join(' · ')}` : ''}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted rtl:rotate-180 group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 group-hover:text-brand transition-[transform,color] duration-150" />
                  </button>
                ))}
              </div>
            )}
          </Card>
        );

      case 'traffic_log':
        return (
          <Card
            role="region"
            aria-labelledby="dash-traffic-log"
            className={cn('rounded-2xl p-6 h-full', isCustomizing && 'xb-bento-editing')}
          >
            <h2 id="dash-traffic-log" className="mb-4 text-base font-bold text-foreground">
              {t('dash.trafficLogTitle')}
            </h2>

            {trafficQuery.isError ? (
              <QueryFailure query={trafficQuery} />
            ) : trafficQuery.isLoading ? (
              <TableRowsSkeleton rows={4} cols={4} />
            ) : trafficLogs.length === 0 ? (
              <p className="py-8 text-center text-sm text-secondary">{t('common.empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-secondary">
                      <th className="pb-3 pe-4">{t('dash.recordDate')}</th>
                      <th className="pb-3 pe-4">↑</th>
                      <th className="pb-3 pe-4">↓</th>
                      <th className="pb-3 text-end">{t('dash.rate')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/75 tabular-nums">
                    {trafficLogs.map((log, idx) => {
                      const daySum = log.u + log.d;
                      const ratio = Math.max(4, Math.round((daySum / maxDailyTraffic) * 100));
                      return (
                        <tr
                          key={`${log.record_at}-${log.server_rate}-${idx}`}
                          className="hover:bg-subtle/35 transition-colors duration-150"
                        >
                          <td className="py-3 pe-4">
                            <div className="font-medium text-foreground">
                              {formatDate(log.record_at)}
                            </div>
                            <Glass
                              variant="regular"
                              className="mt-1.5 h-1 w-24 overflow-hidden rounded-full"
                            >
                              <div
                                className="h-full rounded-full bg-brand/70"
                                style={{ width: `${ratio}%` }}
                              />
                            </Glass>
                          </td>
                          <td className="py-3 pe-4 text-secondary">{formatBytes(log.u)}</td>
                          <td className="py-3 pe-4 text-secondary">{formatBytes(log.d)}</td>
                          <td className="py-3 text-end font-semibold text-foreground">
                            {String(log.server_rate)}x
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('dash.welcome')}</h1>
          {sub?.email && <p className="mt-1 text-sm text-secondary">{sub.email}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={isCustomizing ? 'default' : 'outline'}
            size="sm"
            icon={<LayoutGrid />}
            onClick={() => setIsCustomizing((v) => !v)}
          >
            <span>{isCustomizing ? t('dash.customizeDone') : t('dash.customizeLayout')}</span>
          </Button>
          <Button asChild variant="outline" size="sm" icon={<CreditCard />}>
            <Link to="/plans">
              <span>{t('nav.plans')}</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* Bento Layout Customization Drawer / Workbench */}
      {isCustomizing && (
        <Card className="rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">{t('dash.customizeTitle')}</h2>
              <p className="text-xs text-secondary">{t('dash.customizeDesc')}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={<RotateCcw />}
              onClick={resetLayout}
            >
              <span>{t('appearance.reset')}</span>
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {layout.map((widget, idx) => (
              <div
                key={widget.id}
                draggable
                onDragStart={() => setDragIdx(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIdx === null || dragIdx === idx) return;
                  const next = [...layout];
                  const [moved] = next.splice(dragIdx, 1);
                  if (!moved) return;
                  next.splice(idx, 0, moved);
                  setDragIdx(null);
                  persistLayout(next);
                }}
                onDragEnd={() => setDragIdx(null)}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-xl border border-border/75 bg-subtle/40 px-3 py-2 text-xs',
                  dragIdx === idx && 'opacity-50',
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted" />
                  <span className="truncate font-semibold text-foreground">
                    {widgetLabels[widget.id]}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveWidget(idx, -1)}
                    aria-label={t('dash.moveUp')}
                    className="rounded-lg p-1 text-secondary hover:bg-subtle disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === layout.length - 1}
                    onClick={() => moveWidget(idx, 1)}
                    aria-label={t('dash.moveDown')}
                    className="rounded-lg p-1 text-secondary hover:bg-subtle disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleWidgetWidth(widget.id)}
                    title={widget.cols === 12 ? t('dash.spanFull') : t('dash.spanHalf')}
                    className="inline-flex items-center gap-1 rounded-lg border border-border/70 px-2 py-1 text-[11px] font-medium text-secondary hover:text-foreground cursor-pointer"
                  >
                    {widget.cols === 12 ? (
                      <>
                        <Maximize2 className="h-3 w-3" />
                        <span>{t('dash.spanFull')}</span>
                      </>
                    ) : (
                      <>
                        <Columns2 className="h-3 w-3" />
                        <span>{t('dash.spanHalf')}</span>
                      </>
                    )}
                  </button>
                  <Switch
                    aria-label={widgetLabels[widget.id]}
                    checked={widget.visible}
                    onCheckedChange={(checked) => toggleWidgetVisible(widget.id, checked)}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Subscription Loading / Error / Empty Plan Onboarding */}
      {subQuery.isError && !subQuery.data ? (
        <QueryFailure query={subQuery} />
      ) : subQuery.isLoading ? (
        <QuotaCardSkeleton />
      ) : !hasPlan || !sub ? (
        <Card className="relative overflow-hidden rounded-2xl p-7 sm:p-9">
          <div
            className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-brand/10 blur-3xl"
            aria-hidden="true"
          />
          <h2 className="text-xl font-bold text-foreground">{t('dash.noPlanTitle')}</h2>
          <p className="mt-2 max-w-xl text-sm text-secondary leading-relaxed">
            {t('dash.noPlanDesc')}
          </p>
          <div className="mt-6">
            <Button asChild>
              <Link to="/plans">
                <span>{t('dash.buyPlanCta')}</span>
                <ArrowUpRight />
              </Link>
            </Button>
          </div>
        </Card>
      ) : null}

      {/* Customizable 12-Column Bento Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {layout.map((widget) => {
          if (!widget.visible) return null;
          if ((widget.id === 'quota' || widget.id === 'launchpad') && (subQuery.isLoading || !hasPlan || !sub)) {
            return null;
          }
          const content = renderWidget(widget);
          if (!content) return null;
          return (
            <div key={widget.id} className={cn('min-w-0', colSpanClass(widget.cols))}>
              {content}
            </div>
          );
        })}
      </div>

      {/* Subscription QR Code Modal */}
      <Modal open={qrOpen} onOpenChange={setQrOpen} width="sm" title={t('dash.qrDialogTitle')}>
        <p className="text-sm text-secondary">{t('dash.qrDialogDesc')}</p>
        {sub?.subscribe_url && (
          <div className="mt-4 flex flex-col items-center gap-4 py-2">
            <div className="rounded-2xl border border-border bg-white p-3.5 shadow-xs">
              <QRCodeSVG value={sub.subscribe_url} size={208} level="M" />
            </div>
            <p
              dir="ltr"
              className="w-full break-all rounded-xl bg-subtle/60 p-3 text-left text-xs font-mono text-secondary"
            >
              {sub.subscribe_url}
            </p>
          </div>
        )}
      </Modal>

      {/* Announcement Popup Modal */}
      <Modal
        open={activeNotice !== null}
        onOpenChange={(open) => {
          if (!open) setActiveNotice(null);
        }}
        width="xl"
        title={activeNotice?.title}
      >
        {activeNotice && (
          <div className="space-y-4">
            <p className="text-sm text-secondary tabular-nums">
              {formatDate(activeNotice.created_at)}
            </p>
            {activeNotice.img_url && (
              <img
                src={activeNotice.img_url}
                alt={activeNotice.title}
                className="max-h-56 w-full rounded-xl object-cover border border-border"
              />
            )}
            <div className="xb-markdown text-sm">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeNotice.content}</ReactMarkdown>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
