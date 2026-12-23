import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Modal, SearchField } from 'glisse';
import {
  Activity,
  BookOpen,
  Bot,
  ChartNoAxesCombined,
  Copy,
  Cpu,
  CreditCard,
  Gift,
  GitBranch,
  HeartPulse,
  KeyRound,
  LayoutDashboard,
  MessageSquare,
  Moon,
  Package,
  Palette,
  Receipt,
  Server,
  Settings,
  Sun,
  Users,
} from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { adminPathParams, apiClient, unwrapEnvelope } from '@/api/client';
import { ADMIN_COMMAND_PALETTE_EVENT } from '@/components/layout/AdminShell';
import { formatCents } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

interface AdminCmdItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon: ReactNode;
  onSelect: () => void;
}

export function AdminCommandPalette() {
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onCustomOpen = () => setOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(ADMIN_COMMAND_PALETTE_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(ADMIN_COMMAND_PALETTE_EVENT, onCustomOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setDebouncedQuery('');
      setActiveIndex(0);
      const id = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [query]);

  const canLiveSearch = open && debouncedQuery.length >= 2;

  const usersSearchQuery = useQuery({
    queryKey: ['admin', 'cmd-users', debouncedQuery],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v2/{secure_path}/user/fetch', {
          params: { path: adminPathParams() },
          body: {
            current: 1,
            page_size: 5,
            filter: [{ id: 'email', value: debouncedQuery }],
            sort: [{ id: 'id', desc: true }],
          },
        }),
      ),
    enabled: canLiveSearch,
    staleTime: 15_000,
  });

  const ordersSearchQuery = useQuery({
    queryKey: ['admin', 'cmd-orders', debouncedQuery],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v2/{secure_path}/order/fetch', {
          params: { path: adminPathParams() },
          body: {
            current: 1,
            page_size: 5,
            filter: [{ id: 'trade_no', value: debouncedQuery }],
            sort: [{ id: 'created_at', desc: true }],
          },
        }),
      ),
    enabled: canLiveSearch,
    staleTime: 15_000,
  });

  const nodesQuery = useQuery({
    queryKey: ['admin', 'nodes'],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.GET('/api/v2/{secure_path}/server/manage/getNodes', {
          params: { path: adminPathParams() },
        }),
      ),
    enabled: open,
    staleTime: 30_000,
  });

  const closeAndRun = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const copyText = async (val: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(val);
      toast.success(msg);
    } catch {
      // ignore
    }
  };

  const entries = useMemo<AdminCmdItem[]>(() => {
    const list: AdminCmdItem[] = [];
    const q = query.trim().toLowerCase();

    // 1. Live matched users
    if (canLiveSearch && usersSearchQuery.data?.data) {
      for (const u of usersSearchQuery.data.data) {
        list.push({
          id: `user-${u.id}`,
          group: '匹配用户 (点击跳转并复制邮箱)',
          label: `${u.email} (#${u.id})`,
          hint: u.banned ? '已封禁' : `余额 ${formatCents(u.balance)}`,
          keywords: `${u.email} ${u.id}`,
          icon: <Users className="h-4 w-4" />,
          onSelect: () =>
            closeAndRun(() => {
              void copyText(u.email, `已复制用户邮箱 ${u.email}`);
              void navigate({ to: '/users' });
            }),
        });
      }
    }

    // 2. Live matched orders
    if (canLiveSearch && ordersSearchQuery.data?.data) {
      for (const o of ordersSearchQuery.data.data) {
        list.push({
          id: `order-${o.id}`,
          group: '匹配订单 (点击跳转并复制单号)',
          label: o.trade_no,
          hint: formatCents(o.total_amount),
          keywords: o.trade_no,
          icon: <Receipt className="h-4 w-4" />,
          onSelect: () =>
            closeAndRun(() => {
              void copyText(o.trade_no, `已复制订单号 ${o.trade_no}`);
              void navigate({ to: '/orders' });
            }),
        });
      }
    }

    // 3. Live matched nodes
    if (q.length >= 1 && nodesQuery.data) {
      const matchedNodes = nodesQuery.data
        .filter((n) => `${n.name} ${n.host} ${n.type}`.toLowerCase().includes(q))
        .slice(0, 6);
      for (const n of matchedNodes) {
        list.push({
          id: `node-${n.type}-${n.id}`,
          group: '匹配节点',
          label: `#${n.id} ${n.name}`,
          hint: `${n.type.toUpperCase()} · ${n.host}:${n.port}`,
          keywords: `${n.name} ${n.host} ${n.type}`,
          icon: <Server className="h-4 w-4" />,
          onSelect: () => closeAndRun(() => void navigate({ to: '/nodes' })),
        });
      }
    }

    // 4. Navigation & Quick Actions
    const navItems: { to: string; label: string; kw: string; icon: ReactNode }[] = [
      { to: '/dashboard', label: '数据概览', kw: 'dashboard overview 概览 仪表盘', icon: <LayoutDashboard className="h-4 w-4" /> },
      { to: '/insights', label: '运营数据中心', kw: 'insights analytics 数据 洞察', icon: <ChartNoAxesCombined className="h-4 w-4" /> },
      { to: '/operations', label: '自动化运维中心', kw: 'operations cron health 运维 巡检', icon: <HeartPulse className="h-4 w-4" /> },
      { to: '/site-builder', label: '官网与品牌装修', kw: 'site builder brand landing theme faq 官网 装修 主题 品牌', icon: <Palette className="h-4 w-4" /> },
      { to: '/nodes', label: '节点管理', kw: 'nodes servers xray vless 节点', icon: <Server className="h-4 w-4" /> },
      { to: '/nodes/groups', label: '权限组管理', kw: 'groups permission 权限组', icon: <KeyRound className="h-4 w-4" /> },
      { to: '/nodes/routes', label: '路由规则', kw: 'routes 路由 审计', icon: <GitBranch className="h-4 w-4" /> },
      { to: '/nodes/machines', label: '节点机器托管', kw: 'machines host 机器 托管', icon: <Cpu className="h-4 w-4" /> },
      { to: '/plans', label: '套餐管理', kw: 'plans pricing 套餐 订阅', icon: <Package className="h-4 w-4" /> },
      { to: '/users', label: '用户管理', kw: 'users accounts 用户 封禁', icon: <Users className="h-4 w-4" /> },
      { to: '/orders', label: '订单流水', kw: 'orders trade 订单 流水', icon: <Receipt className="h-4 w-4" /> },
      { to: '/marketing', label: '优惠券与礼品卡', kw: 'coupons giftcards 优惠券 礼品卡', icon: <Gift className="h-4 w-4" /> },
      { to: '/payments', label: '支付网关配置', kw: 'payments stripe epay 支付 网关', icon: <CreditCard className="h-4 w-4" /> },
      { to: '/tickets', label: '工单回复台', kw: 'tickets support 工单 客服', icon: <MessageSquare className="h-4 w-4" /> },
      { to: '/content', label: '公告与知识库', kw: 'notices knowledge 公告 知识库 文档', icon: <BookOpen className="h-4 w-4" /> },
      { to: '/ai', label: 'AI 助手配置', kw: 'ai llm assistant 助手', icon: <Bot className="h-4 w-4" /> },
      { to: '/settings', label: '系统全局设置', kw: 'settings smtp telegram 设置 系统', icon: <Settings className="h-4 w-4" /> },
      { to: '/system', label: '监控与审计日志', kw: 'system horizon logs 队列 监控 日志', icon: <Activity className="h-4 w-4" /> },
    ];

    for (const item of navItems) {
      if (q && !`${item.label} ${item.to} ${item.kw}`.toLowerCase().includes(q)) continue;
      list.push({
        id: `nav-${item.to}`,
        group: '页面导航',
        label: item.label,
        hint: item.to,
        keywords: item.kw,
        icon: item.icon,
        onSelect: () => closeAndRun(() => void navigate({ to: item.to as never })),
      });
    }

    const themeLabel = theme === 'dark' ? '切换至亮色模式' : '切换至暗色模式';
    if (!q || `${themeLabel} theme dark light 主题`.toLowerCase().includes(q)) {
      list.push({
        id: 'act-theme',
        group: '快捷操作',
        label: themeLabel,
        icon: theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
        onSelect: () => closeAndRun(toggleTheme),
      });
    }

    if (q && debouncedQuery.length >= 2) {
      list.push({
        id: 'act-copy-query',
        group: '快捷操作',
        label: `复制“${query.trim()}”`,
        icon: <Copy className="h-4 w-4" />,
        onSelect: () => closeAndRun(() => void copyText(query.trim(), '已复制到剪贴板')),
      });
    }

    return list;
  }, [
    canLiveSearch,
    debouncedQuery.length,
    navigate,
    nodesQuery.data,
    ordersSearchQuery.data?.data,
    query,
    theme,
    toggleTheme,
    usersSearchQuery.data?.data,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, usersSearchQuery.data, ordersSearchQuery.data]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (entries.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % entries.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + entries.length) % entries.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      entries[activeIndex]?.onSelect();
    }
  };

  const grouped = useMemo(() => {
    const map = new Map<string, { item: AdminCmdItem; flatIdx: number }[]>();
    entries.forEach((item, flatIdx) => {
      const arr = map.get(item.group);
      if (arr) {
        arr.push({ item, flatIdx });
      } else {
        map.set(item.group, [{ item, flatIdx }]);
      }
    });
    return Array.from(map.entries());
  }, [entries]);

  return (
    <Modal
      open={open}
      onOpenChange={setOpen}
      title="全局搜索与快捷指令"
      style={{ '--lg-modal-width': '36rem' } as CSSProperties}
    >
      <div onKeyDown={handleKeyDown} className="space-y-3">
        <SearchField
          ref={inputRef}
          size="lg"
          className="w-full"
          value={query}
          onValueChange={setQuery}
          placeholder="输入页面名称、用户邮箱、订单号或节点域名..."
          aria-label="全局搜索"
        />

        {grouped.length === 0 ? (
          <p className="py-8 text-center text-sm text-secondary">未找到匹配结果</p>
        ) : (
          <div className="max-h-88 space-y-3 overflow-y-auto pe-1">
            {grouped.map(([groupName, rows]) => (
              <div key={groupName} className="space-y-1">
                <p className="px-2.5 text-xs font-semibold text-secondary">{groupName}</p>
                <div role="listbox" aria-label={groupName} className="space-y-0.5">
                  {rows.map(({ item, flatIdx }) => {
                    const selected = flatIdx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onPointerEnter={() => setActiveIndex(flatIdx)}
                        onClick={item.onSelect}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-start text-sm transition-colors cursor-pointer',
                          selected
                            ? 'bg-brand-soft text-brand'
                            : 'text-foreground hover:bg-subtle/60',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0 opacity-85">{item.icon}</span>
                          <span className="truncate font-medium">{item.label}</span>
                        </span>
                        {item.hint && (
                          <span className="shrink-0 text-xs text-muted tabular-nums">
                            {item.hint}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between border-t border-border/70 pt-2.5 text-xs text-muted">
          <span>↑↓ 选择 · Enter 跳转 · 输入 ≥2 字符实时检索用户与订单</span>
          <span>ESC</span>
        </div>
      </div>
    </Modal>
  );
}
