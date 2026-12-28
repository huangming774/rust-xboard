import {
  Glass,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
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
  Toolbar,
  ToolbarTitle,
  useSidebar,
} from 'glisse';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  BookOpen,
  Bot,
  ChartNoAxesCombined,
  Cpu,
  CreditCard,
  Crown,
  Gift,
  GitBranch,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  Package,
  Palette,
  Receipt,
  Search,
  Server,
  Settings,
  Sun,
  Users,
} from 'lucide-react';
import { Suspense } from 'react';
import { adminPathParams, apiClient, unwrapEnvelope } from '@/api/client';
import { AppBackdrop } from '@/components/ui/backdrop';
import { AdminCommandPalette } from '@/components/AdminCommandPalette';
import { Button } from '@/components/ui/button';
import { useAdminAuth } from '@/providers/auth';
import { useTheme } from '@/providers/theme';

const TOOLBAR_HEIGHT = 64;

interface NavGroup {
  label: string;
  items: {
    to: string;
    label: string;
    icon: typeof LayoutDashboard;
  }[];
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: '核心概览',
    items: [
      { to: '/dashboard', label: '数据概览', icon: LayoutDashboard },
      { to: '/insights', label: '运营数据中心', icon: ChartNoAxesCombined },
      { to: '/operations', label: '自动化运维中心', icon: HeartPulse },
    ],
  },
  {
    label: '节点中心',
    items: [
      { to: '/nodes', label: '节点管理', icon: Server },
      { to: '/nodes/groups', label: '权限组管理', icon: KeyRound },
      { to: '/nodes/routes', label: '路由规则', icon: GitBranch },
      { to: '/nodes/machines', label: '节点机器托管', icon: Cpu },
    ],
  },
  {
    label: '财务与商业',
    items: [
      { to: '/plans', label: '套餐管理', icon: Package },
      { to: '/users', label: '用户管理', icon: Users },
      { to: '/orders', label: '订单流水', icon: Receipt },
      { to: '/marketing', label: '优惠券与礼品卡', icon: Gift },
      { to: '/membership', label: '会员等级与签到', icon: Crown },
      { to: '/payments', label: '支付网关配置', icon: CreditCard },
    ],
  },
  {
    label: '运营与安全',
    items: [
      { to: '/site-builder', label: '官网与品牌装修', icon: Palette },
      { to: '/tickets', label: '工单回复台', icon: MessageSquare },
      { to: '/content', label: '公告与知识库', icon: BookOpen },
      { to: '/ai', label: 'AI 助手配置', icon: Bot },
      { to: '/settings', label: '系统全局设置', icon: Settings },
      { to: '/system', label: '监控与审计日志', icon: Activity },
    ],
  },
] as const;

function AdminLogo() {
  return (
    <div className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-fg shadow-[0_2px_10px_-2px_rgba(37,99,235,0.5)]">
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

export function AdminShell() {
  return (
    <SidebarProvider className="xb-app" breakpoint={1024}>
      <AppBackdrop />
      <AdminShellFrame />
    </SidebarProvider>
  );
}

export const ADMIN_COMMAND_PALETTE_EVENT = 'xboard-admin:open-command-palette';

export function triggerAdminCommandPalette() {
  window.dispatchEvent(new CustomEvent(ADMIN_COMMAND_PALETTE_EVENT));
}

function AdminShellFrame() {
  const { session, logout } = useAdminAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const activeRoute = useRouterState({ select: (state) => state.matches.at(-1)?.fullPath });
  const { state, isMobile, setOpenMobile } = useSidebar();
  const compact = !isMobile && state === 'collapsed';

  const overrideQuery = useQuery({
    queryKey: ['admin', 'stat-override'],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.GET('/api/v2/{secure_path}/stat/getOverride', {
          params: { path: adminPathParams() },
        }),
      ),
    staleTime: 30_000,
  });

  const pendingTickets = overrideQuery.data?.ticket_pending_total ?? 0;
  const pendingCommissions = overrideQuery.data?.commission_pending_total ?? 0;

  const activeEntry = NAV_GROUPS.flatMap((group) =>
    group.items.filter((item) => item.to === activeRoute).map((item) => ({
      groupLabel: group.label,
      itemLabel: item.label,
    })),
  )[0];

  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  const handleLogout = () => {
    logout();
    void navigate({ to: '/login' });
  };

  const adminInitial = session?.email ? session.email.charAt(0).toUpperCase() : 'A';

  return (
    <>
      <Sidebar aria-label="管理后台导航" collapsible="icon">
        <SidebarHeader>
          <div className={compact ? 'py-1.5' : 'flex items-center gap-3 px-2 py-1.5'}>
            <AdminLogo />
            <span className={compact ? 'sr-only' : 'truncate font-[var(--font-display)] text-sm font-bold leading-tight'}>
              Xboard Admin
            </span>
          </div>
        </SidebarHeader>

        <SidebarContent>
          {NAV_GROUPS.map((group, index) => (
            <SidebarGroup key={group.label} className={compact ? 'w-8.5' : undefined}>
              {index > 0 && <SidebarSeparator />}
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const badgeCount =
                      item.to === '/tickets'
                        ? pendingTickets
                        : item.to === '/orders'
                          ? pendingCommissions
                          : 0;
                    return (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          isActive={item.to === activeRoute}
                          tooltip={item.label}
                          render={<Link to={item.to} onClick={closeOnMobile} />}
                        >
                          <Icon aria-hidden="true" />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                        {badgeCount > 0 && (
                          <SidebarMenuBadge className="tabular-nums">{badgeCount}</SidebarMenuBadge>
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
            {session?.email && (
              <SidebarMenuItem>
                <Glass
                  variant="regular"
                  title={compact ? session.email : undefined}
                  className={compact
                    ? 'flex size-8.5 items-center justify-center rounded-xl'
                    : 'flex items-center gap-2.5 rounded-xl px-3 py-2'}
                >
                  <div className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-brand/15 text-xs font-bold text-brand">
                    {adminInitial}
                  </div>
                  <div className={compact ? 'sr-only' : 'min-w-0 flex-1'}>
                    <div className="truncate text-xs font-medium">{session.email}</div>
                    <div className="text-[11px] text-muted">Administrator</div>
                  </div>
                </Glass>
              </SidebarMenuItem>
            )}
            <SidebarMenuItem>
              <SidebarMenuButton tooltip="退出管理后台" onClick={handleLogout}>
                <LogOut aria-hidden="true" />
                <span>退出管理后台</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset>
        <Toolbar
          aria-label={activeEntry?.itemLabel ?? '管理后台'}
          className="px-3 sm:px-5"
          style={{ position: 'absolute', inset: '0 0 auto', height: TOOLBAR_HEIGHT, zIndex: 1 }}
          items={[
            <SidebarTrigger key="trigger" aria-label="打开导航" />,
            activeEntry ? (
              <ToolbarTitle key="title" title={`${activeEntry.groupLabel} / ${activeEntry.itemLabel}`} />
            ) : null,
            'spacer',
            <Button
              key="cmd"
              type="button"
              variant="outline"
              size="sm"
              icon={<Search />}
              onClick={triggerAdminCommandPalette}
              aria-label="打开全局搜索与快捷命令"
            >
              <span className="hidden sm:inline">全局搜索</span>
              <kbd className="hidden md:inline-block rounded bg-subtle/80 px-1.5 py-0.5 font-sans text-[11px] text-secondary">
                ⌘K
              </kbd>
            </Button>,
            <Button
              key="theme"
              type="button"
              variant="outline"
              size="icon"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? '切换亮色主题' : '切换暗色主题'}
              icon={theme === 'dark' ? <Sun /> : <Moon />}
            />,
          ]}
        />
        <div className="xb-admin-viewport">
          <div
            className="xb-app-scroll"
            style={{ paddingTop: TOOLBAR_HEIGHT, scrollPaddingTop: TOOLBAR_HEIGHT }}
            onScroll={({ currentTarget }) => {
              currentTarget.toggleAttribute('data-scrolled', currentTarget.scrollTop > 0);
            }}
          >
            <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-7 sm:py-7">
              <Suspense
                fallback={
                  <div className="flex justify-center py-16">
                    <Spinner aria-label="正在加载" />
                  </div>
                }
              >
                <Outlet />
              </Suspense>
            </div>
          </div>
          <div aria-hidden="true" className="lg-scroll-edge" data-bar="" style={{ height: TOOLBAR_HEIGHT }}>
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      </SidebarInset>
      <AdminCommandPalette />
    </>
  );
}
