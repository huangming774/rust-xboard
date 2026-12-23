import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { SearchField } from 'glisse';
import {
  BookOpen,
  Bot,
  Copy,
  CreditCard,
  Gift,
  Globe,
  LayoutDashboard,
  LayoutGrid,
  MessageSquare,
  Moon,
  Receipt,
  Server,
  Sun,
  UserCog,
  Users,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient, type Schemas, unwrapEnvelope, unwrapRaw } from '@/api/client';
import {
  OPEN_COMMAND_PALETTE_EVENT,
  OPEN_DASHBOARD_CUSTOMIZER_EVENT,
} from '@/components/layout/TopControls';
import { Modal } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { SUPPORTED_LOCALES } from '@/locales/ui';
import { useI18n } from '@/providers/i18n';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

interface CommandEntry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon: ReactNode;
  onSelect: () => void;
}

export function CommandPalette() {
  const { locale, setLocale, locales, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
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
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onCustomOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const id = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  const subQuery = useQuery({
    queryKey: ['user', 'subscribe'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/getSubscribe')),
    enabled: open,
    staleTime: 60_000,
  });

  const nodesQuery = useQuery({
    queryKey: ['user', 'nodes'],
    queryFn: async () => unwrapRaw(await apiClient.GET('/api/v1/user/server/fetch')),
    enabled: open,
    staleTime: 60_000,
  });

  const docsQuery = useQuery({
    queryKey: ['user', 'knowledge-cmd', locale],
    queryFn: async () => {
      const data = unwrapEnvelope(
        await apiClient.GET('/api/v1/user/knowledge/fetch', {
          params: { query: { language: locale } },
        }),
      );
      if (typeof data === 'object' && data !== null && 'id' in data && 'title' in data) {
        return [data as Schemas['KnowledgeDto']];
      }
      const list: Schemas['KnowledgeDto'][] = [];
      for (const arr of Object.values(data ?? {})) {
        for (const item of arr) list.push(item);
      }
      return list;
    },
    enabled: open,
    staleTime: 120_000,
  });

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('common.copied'));
    } catch {
      // ignore
    }
  };

  const closeAndRun = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const allEntries = useMemo<CommandEntry[]>(() => {
    const entries: CommandEntry[] = [];
    const subUrl = subQuery.data?.subscribe_url;

    // 1. Quick Actions
    if (subUrl) {
      const withFlag = (flag: string) =>
        `${subUrl}${subUrl.includes('?') ? '&' : '?'}flag=${flag}`;
      entries.push(
        {
          id: 'act-copy-sub',
          group: t('cmd.groupActions'),
          label: t('dash.copySubLink'),
          hint: 'URL',
          keywords: 'subscribe copy url 订阅 复制',
          icon: <Copy className="h-4 w-4" />,
          onSelect: () => closeAndRun(() => void copyText(subUrl)),
        },
        {
          id: 'act-copy-clash',
          group: t('cmd.groupActions'),
          label: `${t('dash.copySubLink')} · Clash Meta`,
          hint: 'Mihomo',
          keywords: 'clash meta mihomo yaml 订阅',
          icon: <Copy className="h-4 w-4" />,
          onSelect: () => closeAndRun(() => void copyText(withFlag('meta'))),
        },
        {
          id: 'act-copy-singbox',
          group: t('cmd.groupActions'),
          label: `${t('dash.copySubLink')} · Sing-box`,
          hint: 'JSON',
          keywords: 'sing-box singbox sfi sfa 订阅',
          icon: <Copy className="h-4 w-4" />,
          onSelect: () => closeAndRun(() => void copyText(withFlag('sing-box'))),
        },
      );
    }

    entries.push(
      {
        id: 'act-customize-dash',
        group: t('cmd.groupActions'),
        label: t('dash.customizeLayout'),
        keywords: 'layout bento customize 卡片 布局 自定义',
        icon: <LayoutGrid className="h-4 w-4" />,
        onSelect: () =>
          closeAndRun(() => {
            void navigate({ to: '/dashboard' });
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent(OPEN_DASHBOARD_CUSTOMIZER_EVENT));
            }, 80);
          }),
      },
      {
        id: 'act-toggle-theme',
        group: t('cmd.groupActions'),
        label: theme === 'dark' ? t('theme.light') : t('theme.dark'),
        keywords: 'theme dark light 主题 暗色 亮色',
        icon: theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
        onSelect: () => closeAndRun(toggleTheme),
      },
    );

    // 2. Navigation
    const navRoutes = [
      { to: '/dashboard', label: t('nav.dashboard'), icon: <LayoutDashboard className="h-4 w-4" />, kw: 'home dashboard 仪表盘 首页' },
      { to: '/plans', label: t('nav.plans'), icon: <CreditCard className="h-4 w-4" />, kw: 'plan buy subscribe 购买 套餐' },
      { to: '/nodes', label: t('nav.nodes'), icon: <Server className="h-4 w-4" />, kw: 'nodes servers status 节点 状态 地图' },
      { to: '/orders', label: t('nav.orders'), icon: <Receipt className="h-4 w-4" />, kw: 'orders billing 订单 账单' },
      { to: '/invites', label: t('nav.invites'), icon: <Users className="h-4 w-4" />, kw: 'invites commission 邀请 返佣' },
      { to: '/gift-cards', label: t('nav.giftCards'), icon: <Gift className="h-4 w-4" />, kw: 'redeem gift card 兑换 礼品卡' },
      { to: '/tickets', label: t('nav.tickets'), icon: <MessageSquare className="h-4 w-4" />, kw: 'tickets support 工单 客服' },
      { to: '/knowledge', label: t('nav.knowledge'), icon: <BookOpen className="h-4 w-4" />, kw: 'docs tutorial knowledge 文档 教程' },
      { to: '/ai', label: t('nav.ai'), icon: <Bot className="h-4 w-4" />, kw: 'ai assistant chat 助手' },
      { to: '/profile', label: t('nav.profile'), icon: <UserCog className="h-4 w-4" />, kw: 'profile password security 个人 密码' },
    ] as const;

    for (const item of navRoutes) {
      entries.push({
        id: `nav-${item.to}`,
        group: t('cmd.groupNav'),
        label: item.label,
        hint: item.to,
        keywords: item.kw,
        icon: item.icon,
        onSelect: () => closeAndRun(() => void navigate({ to: item.to })),
      });
    }

    // 3. Nodes (shown when query is non-empty or top 5)
    const nodeList = Array.isArray(nodesQuery.data?.data) ? nodesQuery.data.data : [];
    for (const node of nodeList) {
      entries.push({
        id: `node-${node.type}-${node.id}`,
        group: t('cmd.groupNodes'),
        label: node.name,
        hint: `${node.type.toUpperCase()} · ${String(node.rate)}x`,
        keywords: `${node.name} ${node.type} ${(Array.isArray(node.tags) ? node.tags : []).join(' ')}`,
        icon: <Server className="h-4 w-4" />,
        onSelect: () => closeAndRun(() => void navigate({ to: '/nodes' })),
      });
    }

    // 4. Docs
    const docList = Array.isArray(docsQuery.data) ? docsQuery.data : [];
    for (const doc of docList) {
      entries.push({
        id: `doc-${doc.id}`,
        group: t('cmd.groupDocs'),
        label: doc.title,
        hint: doc.category,
        keywords: `${doc.title} ${doc.category}`,
        icon: <BookOpen className="h-4 w-4" />,
        onSelect: () => closeAndRun(() => void navigate({ to: '/knowledge' })),
      });
    }

    // 5. Languages (when searching language names)
    for (const code of SUPPORTED_LOCALES) {
      if (code === locale) continue;
      entries.push({
        id: `lang-${code}`,
        group: t('cmd.groupActions'),
        label: `${locales[code]} (${code})`,
        keywords: `language locale 语言 ${code} ${locales[code]}`,
        icon: <Globe className="h-4 w-4" />,
        onSelect: () => closeAndRun(() => setLocale(code)),
      });
    }

    return entries;
  }, [
    docsQuery.data,
    locale,
    locales,
    navigate,
    nodesQuery.data?.data,
    setLocale,
    subQuery.data?.subscribe_url,
    t,
    theme,
    toggleTheme,
  ]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Default view: Quick Actions + Navigation (exclude all language/node spam until typed)
      return allEntries.filter(
        (e) =>
          !e.id.startsWith('lang-') &&
          !e.id.startsWith('node-') &&
          !e.id.startsWith('doc-'),
      );
    }
    return allEntries
      .filter((e) => {
        const hay = `${e.label} ${e.hint ?? ''} ${e.keywords ?? ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 24);
  }, [allEntries, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (filteredEntries.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % filteredEntries.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + filteredEntries.length) % filteredEntries.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      filteredEntries[activeIndex]?.onSelect();
    }
  };

  // Group entries preserving order
  const grouped = useMemo(() => {
    const map = new Map<string, { entry: CommandEntry; flatIdx: number }[]>();
    filteredEntries.forEach((entry, flatIdx) => {
      const arr = map.get(entry.group);
      if (arr) {
        arr.push({ entry, flatIdx });
      } else {
        map.set(entry.group, [{ entry, flatIdx }]);
      }
    });
    return Array.from(map.entries());
  }, [filteredEntries]);

  return (
    <Modal open={open} onOpenChange={setOpen} width="lg" title={t('cmd.title')}>
      <div onKeyDown={handleKeyDown} className="space-y-3">
        <SearchField
          ref={inputRef}
          size="lg"
          className="w-full"
          value={query}
          onValueChange={setQuery}
          placeholder={t('cmd.placeholder')}
          aria-label={t('cmd.placeholder')}
        />

        {grouped.length === 0 ? (
          <p className="py-8 text-center text-sm text-secondary">{t('cmd.noResults')}</p>
        ) : (
          <div className="max-h-84 space-y-3 overflow-y-auto pe-1">
            {grouped.map(([groupName, rows]) => (
              <div key={groupName} className="space-y-1">
                <p className="px-2.5 text-xs font-semibold text-secondary">{groupName}</p>
                <div role="listbox" aria-label={groupName} className="space-y-0.5">
                  {rows.map(({ entry, flatIdx }) => {
                    const selected = flatIdx === activeIndex;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onPointerEnter={() => setActiveIndex(flatIdx)}
                        onClick={entry.onSelect}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-start text-sm transition-colors cursor-pointer',
                          selected
                            ? 'bg-brand-soft text-brand'
                            : 'text-foreground hover:bg-subtle/60',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="shrink-0 text-current opacity-85">{entry.icon}</span>
                          <span className="truncate font-medium">{entry.label}</span>
                        </span>
                        {entry.hint && (
                          <span className="shrink-0 text-xs text-muted tabular-nums">
                            {entry.hint}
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
          <span>↑↓ {t('cmd.hintNavigate')} · ↵ {t('cmd.hintSelect')}</span>
          <span>ESC</span>
        </div>
      </div>
    </Modal>
  );
}
