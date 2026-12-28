import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Glass,
  ScrollArea,
  Sheet,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
  Spinner,
  TabBar,
  Toolbar,
  ToolbarTitle,
  useSidebar,
} from 'glisse';
import {
  BookOpen,
  Bot,
  ChevronRight,
  CreditCard,
  Crown,
  Gift,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Receipt,
  Server,
  UserCog,
  Users,
} from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { apiClient, unwrapEnvelope } from '@/api/client';
import { AppBackdrop } from '@/components/ui/backdrop';
import { CommandPalette } from '@/components/CommandPalette';
import { formatCents } from '@/lib/format';
import { isSafeUrl } from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth';
import { useI18n } from '@/providers/i18n';
import { TopControls } from './TopControls';

/** Height of the glass toolbar the content scrolls under (keep in sync with `AiAssistantPage`). */
const TOOLBAR_DEPTH = 64;
const MOBILE_TABBAR_FOOT_DEPTH = 86;

function BrandLogo({ logo }: { logo?: string | null }) {
  if (logo && isSafeUrl(logo)) {
    return (
      <img
        src={logo}
        alt=""
        className="h-8.5 w-8.5 shrink-0 rounded-xl object-cover shadow-xs"
      />
    );
  }
  return (
    <div className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-fg shadow-[0_2px_10px_-2px_rgba(2,132,199,0.5)]">
      <svg viewBox="0 0 24 24" fill="none" className="h-4.5 w-4.5" aria-hidden="true">
        <path
          d="M4 12C4 7.58172 7.58172 4 12 4C16.4183 4 20 7.58172 20 12C20 16.4183 16.4183 20 12 20"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M7.5 16.5L16.5 7.5M16.5 7.5H11M16.5 7.5V13"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function AppShell() {
  return (
    <SidebarProvider className="xb-app" breakpoint={1024}>
      <AppBackdrop />
      <AppShellFrame />
    </SidebarProvider>
  );
}

function AppShellFrame() {
  const { t } = useI18n();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { isMobile, setOpenMobile } = useSidebar();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);

  const userQuery = useQuery({
    queryKey: ['user', 'info'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/info')),
    staleTime: 30_000,
  });

  const statQuery = useQuery({
    queryKey: ['user', 'stat'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/getStat')),
    staleTime: 30_000,
  });

  const commConfigQuery = useQuery({
    queryKey: ['user', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/comm/config')),
    staleTime: 120_000,
  });

  const guestConfig = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 300_000,
  }).data;

  const brand = guestConfig?.app_name || 'Xboard';
  const currencySymbol = commConfigQuery.data?.currency_symbol ?? '¥';
  const pendingOrders = statQuery.data?.[0] ?? 0;
  const openTickets = statQuery.data?.[1] ?? 0;

  const navGroups = [
    [
      { to: '/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard, badge: 0 },
      { to: '/plans', label: t('nav.plans'), icon: CreditCard, badge: 0 },
      { to: '/nodes', label: t('nav.nodes'), icon: Server, badge: 0 },
    ],
    [
      { to: '/orders', label: t('nav.orders'), icon: Receipt, badge: pendingOrders },
      { to: '/membership', label: t('nav.membership'), icon: Crown, badge: 0 },
      { to: '/invites', label: t('nav.invites'), icon: Users, badge: 0 },
      { to: '/gift-cards', label: t('nav.giftCards'), icon: Gift, badge: 0 },
    ],
    [
      { to: '/tickets', label: t('nav.tickets'), icon: MessageSquare, badge: openTickets },
      { to: '/knowledge', label: t('nav.knowledge'), icon: BookOpen, badge: 0 },
      { to: '/ai', label: t('nav.ai'), icon: Bot, badge: 0 },
      { to: '/profile', label: t('nav.profile'), icon: UserCog, badge: 0 },
    ],
  ] as const;

  const isActivePath = (target: string) =>
    pathname === target || pathname.startsWith(`${target}/`);
  const isAiFullBleed = isActivePath('/ai');
  const activeNav = navGroups.flat().find((item) => isActivePath(item.to));

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
    setMoreSheetOpen(false);
  };

  const handleLogout = () => {
    setMoreSheetOpen(false);
    logout();
    void navigate({ to: '/login' });
  };

  const userEmail = userQuery.data?.email ?? '';
  const avatarInitial = userEmail ? userEmail.charAt(0).toUpperCase() : 'U';

  // Mobile floating TabBar tracks the 4 primary routes + 'more' for all secondary routes
  const primaryTabRoutes = ['/dashboard', '/plans', '/nodes', '/tickets'] as const;
  const activeMobileTab = moreSheetOpen
    ? 'more'
    : (primaryTabRoutes.find((r) => isActivePath(r)) ?? 'more');

  const moreItems = [
    { to: '/membership', label: t('nav.membership'), icon: Crown, badge: 0 },
    { to: '/orders', label: t('nav.orders'), icon: Receipt, badge: pendingOrders },
    { to: '/invites', label: t('nav.invites'), icon: Users, badge: 0 },
    { to: '/gift-cards', label: t('nav.giftCards'), icon: Gift, badge: 0 },
    { to: '/knowledge', label: t('nav.knowledge'), icon: BookOpen, badge: 0 },
    { to: '/ai', label: t('nav.ai'), icon: Bot, badge: 0 },
    { to: '/profile', label: t('nav.profile'), icon: UserCog, badge: 0 },
  ] as const;

  return (
    <>
      <Sidebar aria-label={brand} collapsible="icon">
        <SidebarHeader>
          <div className="flex items-center gap-3 px-2 py-1.5">
            <BrandLogo logo={guestConfig?.logo} />
            <span className="truncate font-[var(--font-display)] text-lg font-bold tracking-tight group-data-[collapsible=icon]:hidden">
              {brand}
            </span>
          </div>
        </SidebarHeader>

        <SidebarContent>
          {navGroups.map((group, groupIdx) => (
            <SidebarGroup key={group[0].to}>
              {groupIdx > 0 && <SidebarSeparator />}
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.map((item) => {
                    const Icon = item.icon;
                    return (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          isActive={isActivePath(item.to)}
                          tooltip={item.label}
                          render={<Link to={item.to} onClick={closeOnMobile} />}
                        >
                          <Icon aria-hidden="true" />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                        {item.badge > 0 && (
                          <SidebarMenuBadge className="tabular-nums">
                            {item.badge}
                          </SidebarMenuBadge>
                        )}
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>

        <SidebarFooter>
          <SidebarMenu>
            {userQuery.data && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  size="lg"
                  isActive={false}
                  tooltip={userEmail}
                  render={<Link to="/profile" onClick={closeOnMobile} />}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand/15 text-xs font-semibold text-brand">
                    {avatarInitial}
                  </span>
                  <span className="min-w-0 flex-1 text-start">
                    <span className="block truncate text-xs font-medium">{userEmail}</span>
                    <span className="block text-xs text-secondary tabular-nums">
                      {formatCents(userQuery.data.balance, currencySymbol)}
                    </span>
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            <SidebarMenuItem>
              <SidebarMenuButton tooltip={t('nav.logout')} onClick={handleLogout}>
                <LogOut aria-hidden="true" />
                <span>{t('nav.logout')}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset>
        <Toolbar
          aria-label={activeNav?.label ?? brand}
          className="px-3 sm:px-5"
          style={{ position: 'absolute', inset: '0 0 auto', height: TOOLBAR_DEPTH, zIndex: 1 }}
          items={[
            !isMobile ? (
              <SidebarTrigger key="trigger" aria-label="Toggle navigation" />
            ) : (
              <BrandLogo key="mobile-logo" logo={guestConfig?.logo} />
            ),
            <ToolbarTitle key="title" title={activeNav?.label ?? brand} />,
            'spacer',
            <TopControls key="controls" showSearch showAppearance />,
          ]}
        />
        <ScrollArea
          ref={scrollRef}
          bar={TOOLBAR_DEPTH}
          foot={isMobile && !isAiFullBleed ? MOBILE_TABBAR_FOOT_DEPTH : undefined}
          className="xb-app-scroll"
        >
          <div
            className={cn(
              'w-full',
              isAiFullBleed
                ? 'flex min-h-0 flex-col'
                : cn(
                    'mx-auto max-w-6xl px-4 pt-2 sm:px-7',
                    isMobile ? 'pb-28' : 'pb-8',
                  ),
            )}
          >
            <Suspense
              fallback={
                <div className="flex justify-center py-16">
                  <Spinner aria-label={t('common.loading')} />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </div>
        </ScrollArea>

        {isMobile && (
          <>
            <nav className="xb-mobile-tabbar-dock" aria-label={brand}>
              <TabBar
                aria-label={brand}
                value={activeMobileTab}
                onValueChange={(val) => {
                  if (!val) return;
                  if (val === 'more') {
                    setMoreSheetOpen(true);
                  } else {
                    setMoreSheetOpen(false);
                    void navigate({ to: val });
                  }
                }}
                items={[
                  {
                    value: '/dashboard',
                    label: t('nav.dashboard'),
                    icon: <LayoutDashboard className="h-4.5 w-4.5" />,
                  },
                  {
                    value: '/plans',
                    label: t('nav.plans'),
                    icon: <CreditCard className="h-4.5 w-4.5" />,
                  },
                  {
                    value: '/nodes',
                    label: t('nav.nodes'),
                    icon: <Server className="h-4.5 w-4.5" />,
                  },
                  {
                    value: '/tickets',
                    label: openTickets > 0 ? `${t('nav.tickets')} (${openTickets})` : t('nav.tickets'),
                    icon: <MessageSquare className="h-4.5 w-4.5" />,
                  },
                  {
                    value: 'more',
                    label: t('nav.more'),
                    icon: <MoreHorizontal className="h-4.5 w-4.5" />,
                  },
                ]}
              />
            </nav>

            <Sheet
              open={moreSheetOpen}
              onOpenChange={setMoreSheetOpen}
              title={t('nav.more')}
              handle
              closeButton
              snapPoints={[0.68, 0.92]}
            >
              <div className="space-y-4 pb-4">
                {userQuery.data && (
                  <Glass variant="regular" className="flex items-center gap-3 rounded-2xl p-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-sm font-bold text-brand">
                      {avatarInitial}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">{userEmail}</p>
                      <p className="text-xs text-secondary tabular-nums">
                        {t('common.balance')}: {formatCents(userQuery.data.balance, currencySymbol)}
                      </p>
                    </div>
                  </Glass>
                )}

                <div className="grid grid-cols-1 gap-2">
                  {moreItems.map((item) => {
                    const Icon = item.icon;
                    const active = isActivePath(item.to);
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMoreSheetOpen(false)}
                        className={cn(
                          'flex items-center justify-between rounded-2xl px-4 py-3 text-sm font-medium transition-colors',
                          active
                            ? 'bg-brand-soft text-brand'
                            : 'hover:bg-subtle/60 text-foreground',
                        )}
                      >
                        <span className="flex items-center gap-3">
                          <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                          <span>{item.label}</span>
                        </span>
                        <span className="flex items-center gap-2">
                          {item.badge > 0 && (
                            <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-brand-fg tabular-nums">
                              {item.badge}
                            </span>
                          )}
                          <ChevronRight className="h-4 w-4 text-muted rtl:rotate-180" />
                        </span>
                      </Link>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center gap-3 rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm font-medium text-danger transition-colors hover:bg-danger/15 cursor-pointer"
                >
                  <LogOut className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                  <span>{t('nav.logout')}</span>
                </button>
              </div>
            </Sheet>
          </>
        )}
      </SidebarInset>
      <CommandPalette />
    </>
  );
}
