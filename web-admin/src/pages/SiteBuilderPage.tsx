import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Glass } from 'glisse';
import {
  ExternalLink,
  GripVertical,
  Laptop,
  Moon,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  Trash2,
} from 'lucide-react';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import {
  ApiRequestError,
  adminPathParams,
  apiClient,
  unwrapEnvelope,
} from '@/api/client';
import { ReadError } from '@/components/Centre';
import { Button } from '@/components/ui/button';
import {
  Card,
  SegmentedControl,
  Slider,
  Stepper,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/controls';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatCents } from '@/lib/format';
import {
  BACKDROP_PRESETS,
  type BackdropPreset,
  BRAND_COLOR_PRESETS,
  computeBrandTokens,
  isSafeUrl,
  type LandingFaqItem,
  type LandingFooterLink,
  type LandingLocaleFields,
  type LandingPageConfig,
  parseSiteThemeConfig,
  type SiteThemeConfig,
} from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

type PreviewViewport = 'desktop' | 'tablet' | 'mobile';
type TargetLocale = 'default' | 'zh-CN' | 'en-US' | 'zh-TW' | 'ja-JP';

const DEFAULT_FAQ_TEMPLATES: readonly LandingFaqItem[] = [
  {
    id: 'faq-1',
    q: '支持哪些平台与代理客户端？',
    a: '全面兼容 Windows、macOS、iOS、Android 与 Linux，支持 Clash Verge Rev、Mihomo、Sing-box、Shadowrocket、Surge、Stash 与 Loon 一键导入。',
  },
  {
    id: 'faq-2',
    q: '付款后多久生效，流量何时重置？',
    a: '订单支付完成后系统秒级自动下发订阅配额；周期订阅按账单日自动清零重置已用流量。',
  },
  {
    id: 'faq-3',
    q: '支持中途升级更高配额套餐吗？',
    a: '支持随时升级或续费，系统会自动按剩余价值精确折算抵扣差价。',
  },
];

function readConfigSiteSection(root: unknown): Record<string, unknown> {
  if (typeof root !== 'object' || root === null) return {};
  const sec = (root as Record<string, unknown>).site;
  return typeof sec === 'object' && sec !== null && !Array.isArray(sec)
    ? (sec as Record<string, unknown>)
    : {};
}

function SortableFaqEditorCard({
  item,
  index,
  onChange,
  onRemove,
}: {
  item: LandingFaqItem;
  index: number;
  onChange: (patch: Partial<LandingFaqItem>) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'rounded-2xl border border-border/80 bg-subtle/35 p-4 space-y-3',
        isDragging && 'opacity-70 ring-1 ring-brand',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="cursor-grab rounded-lg p-1 text-muted hover:text-foreground active:cursor-grabbing"
            aria-label={`拖拽排序问题 ${index + 1}`}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <span className="text-xs font-semibold text-secondary tabular-nums">
            FAQ #{index + 1}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRemove}
          aria-label="删除该问答"
        >
          <Trash2 className="h-3.5 w-3.5 text-danger" />
        </Button>
      </div>

      <div className="space-y-1.5">
        <Label>问题标题</Label>
        <Input
          value={item.q}
          onChange={(e) => onChange({ q: e.target.value })}
          placeholder="例如：支持哪些系统与客户端？"
        />
      </div>

      <div className="space-y-1.5">
        <Label>回答正文</Label>
        <Textarea
          rows={2}
          value={item.a}
          onChange={(e) => onChange({ a: e.target.value })}
          placeholder="输入简洁清晰的解答..."
        />
      </div>
    </div>
  );
}

export function SiteBuilderPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { theme } = useTheme();

  const [activeTab, setActiveTab] = useState('brand');
  const [targetLocale, setTargetLocale] = useState<TargetLocale>('default');
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [previewDark, setPreviewDark] = useState<boolean>(theme === 'dark');

  const [appName, setAppName] = useState('Xboard');
  const [appDesc, setAppDesc] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [draft, setDraft] = useState<SiteThemeConfig>({
    brand_color: 'ocean',
    backdrop_preset: 'aurora',
    backdrop_intensity: 85,
    reduced_glass_default: false,
    landing: {},
  });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const themesQuery = useQuery({
    queryKey: ['admin', 'themes'],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.GET('/api/v2/{secure_path}/theme/getThemes', {
          params: { path: adminPathParams() },
        }),
      ),
  });

  const activeThemeName = themesQuery.data?.active || 'Xboard';

  const themeConfigQuery = useQuery({
    queryKey: ['admin', 'theme-config', activeThemeName],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v2/{secure_path}/theme/getThemeConfig', {
          params: { path: adminPathParams() },
          body: { name: activeThemeName },
        }),
      ),
    enabled: Boolean(activeThemeName),
  });

  const siteSettingsQuery = useQuery({
    queryKey: ['admin', 'config'],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.GET('/api/v2/{secure_path}/config/fetch', {
          params: { path: adminPathParams() },
        }),
      ),
  });

  const plansQuery = useQuery({
    queryKey: ['admin', 'plans'],
    queryFn: async () =>
      unwrapEnvelope(
        await apiClient.GET('/api/v2/{secure_path}/plan/fetch', {
          params: { path: adminPathParams() },
        }),
      ),
  });

  const hydrateFromServer = () => {
    if (siteSettingsQuery.data) {
      const site = readConfigSiteSection(siteSettingsQuery.data);
      setAppName(typeof site.app_name === 'string' && site.app_name ? site.app_name : 'Xboard');
      setAppDesc(typeof site.app_description === 'string' ? site.app_description : '');
      setLogoUrl(typeof site.logo === 'string' ? site.logo : '');
    }
    if (themeConfigQuery.data !== undefined) {
      const parsed = parseSiteThemeConfig(themeConfigQuery.data);
      setDraft({
        brand_color: parsed.brand_color ?? 'ocean',
        backdrop_preset: parsed.backdrop_preset ?? 'aurora',
        backdrop_image_url: parsed.backdrop_image_url ?? '',
        backdrop_intensity: parsed.backdrop_intensity ?? 85,
        reduced_glass_default: parsed.reduced_glass_default ?? false,
        favicon_url: parsed.favicon_url ?? '',
        footer_text: parsed.footer_text ?? '',
        support_url: parsed.support_url ?? '',
        landing: parsed.landing ?? {},
      });
    }
  };

  useEffect(() => {
    hydrateFromServer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteSettingsQuery.data, themeConfigQuery.data]);

  // Read/write helpers for either default landing config or a specific locale override
  const currentFields: LandingLocaleFields = useMemo(() => {
    const landing = draft.landing ?? {};
    if (targetLocale === 'default') return landing;
    return landing.locale_overrides?.[targetLocale] ?? {};
  }, [draft.landing, targetLocale]);

  const updateLocaleFields = (updater: (prev: LandingLocaleFields) => LandingLocaleFields) => {
    setDraft((prev) => {
      const landing: LandingPageConfig = { ...(prev.landing ?? {}) };
      if (targetLocale === 'default') {
        const updated = updater(landing);
        return {
          ...prev,
          landing: {
            ...updated,
            locale_overrides: landing.locale_overrides,
          },
        };
      }
      const prevOverrides = { ...(landing.locale_overrides ?? {}) };
      prevOverrides[targetLocale] = updater(prevOverrides[targetLocale] ?? {});
      return {
        ...prev,
        landing: {
          ...landing,
          locale_overrides: prevOverrides,
        },
      };
    });
  };

  const faqs = currentFields.faqs ?? [];
  const footerLinks = currentFields.cta_footer?.links ?? [];

  const handleFaqDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = faqs.findIndex((f) => f.id === active.id);
    const newIndex = faqs.findIndex((f) => f.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const reordered = arrayMove(faqs, oldIndex, newIndex);
    updateLocaleFields((prev) => ({ ...prev, faqs: reordered }));
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      // Validate optional URLs before submission
      const urlChecks: [string, string | undefined][] = [
        ['品牌 Logo URL', logoUrl],
        ['站点 Favicon URL', draft.favicon_url],
        ['自定义背景壁纸 URL', draft.backdrop_image_url],
        ['客服支持链接', draft.support_url],
        ['顶部活动跳转链接', currentFields.promo_banner?.cta_href],
        ['首屏桌面主视觉图', currentFields.hero?.hero_image_url],
        ['首屏手机主视觉图', currentFields.hero?.hero_mobile_image_url],
      ];
      for (const [label, val] of urlChecks) {
        if (val && val.trim() && !isSafeUrl(val.trim())) {
          throw new ApiRequestError(`${label} 仅支持 https://、http://、mailto: 或站内相对路径`);
        }
      }

      await unwrapEnvelope(
        await apiClient.POST('/api/v2/{secure_path}/config/save', {
          params: { path: adminPathParams() },
          body: {
            app_name: appName.trim() || 'Xboard',
            app_description: appDesc.trim() || null,
            logo: logoUrl.trim() || null,
          },
        }),
      );

      return unwrapEnvelope(
        await apiClient.POST('/api/v2/{secure_path}/theme/saveThemeConfig', {
          params: { path: adminPathParams() },
          body: {
            name: activeThemeName,
            config: draft,
          },
        }),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'theme-config'] });
      void queryClient.invalidateQueries({ queryKey: ['guest', 'comm', 'config'] });
      toast.success('品牌主题与官网装修已发布生效');
    },
    onError: (err) => {
      toast.error(err instanceof ApiRequestError ? err.message : '保存装修配置失败');
    },
  });

  // Live preview resolved tokens & values
  const previewMode = previewDark ? 'dark' : 'light';
  const previewTokens = useMemo(
    () => computeBrandTokens(draft.brand_color ?? 'ocean', previewMode),
    [draft.brand_color, previewMode],
  );

  const previewBanner = currentFields.promo_banner ?? draft.landing?.promo_banner;
  const previewHero = currentFields.hero ?? draft.landing?.hero;
  const previewBento = currentFields.bento ?? draft.landing?.bento;
  const previewPlansSec = currentFields.plans_section ?? draft.landing?.plans_section;
  const previewFaqs =
    (currentFields.faqs && currentFields.faqs.length > 0
      ? currentFields.faqs
      : draft.landing?.faqs && draft.landing.faqs.length > 0
        ? draft.landing.faqs
        : DEFAULT_FAQ_TEMPLATES);
  const previewFooter = currentFields.cta_footer ?? draft.landing?.cta_footer;

  const demoUsed = previewBento?.demo_used_gb ?? 142;
  const demoTotal = Math.max(1, previewBento?.demo_total_gb ?? 500);
  const demoReset = previewBento?.demo_reset_days ?? 18;
  const demoPct = Math.min(100, Math.round((demoUsed / demoTotal) * 100));

  const visiblePlans = useMemo(
    () => (plansQuery.data ?? []).filter((p) => p.show).slice(0, 3),
    [plansQuery.data],
  );

  const customHexValue =
    draft.brand_color && /^#[0-9a-fA-F]{6}$/.test(draft.brand_color)
      ? draft.brand_color
      : '#0284c7';

  if (themeConfigQuery.isError) return <ReadError query={themeConfigQuery} />;

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">官网与品牌装修</h1>
          <p className="text-xs text-secondary">
            可视化定制全局主题色、液态玻璃极光背景、品牌标识及落地页文案、精选套餐与 FAQ，保存即刻全站生效。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <a href="/" target="_blank" rel="noopener noreferrer">
              <ExternalLink className="h-3.5 w-3.5" />
              <span>打开真实官网</span>
            </a>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              hydrateFromServer();
              toast.success('已还原至上次保存状态');
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>还原草稿</span>
          </Button>
          <Button
            type="button"
            size="sm"
            loading={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-3.5 w-3.5" />
            <span>保存并发布</span>
          </Button>
        </div>
      </div>

      {/* Main Split Workbench */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Left: Section Tabs Editor */}
        <div className="xl:col-span-6 space-y-4">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
            <TabsList aria-label="装修模块分区">
              <TabsTrigger value="brand">品牌与主题</TabsTrigger>
              <TabsTrigger value="hero">首屏与营销</TabsTrigger>
              <TabsTrigger value="bento">特性与套餐</TabsTrigger>
              <TabsTrigger value="faq">FAQ 问答</TabsTrigger>
              <TabsTrigger value="footer">页脚与链接</TabsTrigger>
            </TabsList>

            {activeTab !== 'brand' && (
              <Card className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
                <div>
                  <p className="text-xs font-semibold text-foreground">当前编辑语言层</p>
                  <p className="text-[11px] text-secondary">
                    “全局默认”对所有语言生效；选择特定语种可单独覆盖该语言文案。
                  </p>
                </div>
                <Select
                  aria-label="选择编辑语种"
                  className="w-44"
                  value={targetLocale}
                  onValueChange={(next) => setTargetLocale((next as TargetLocale) ?? 'default')}
                  items={[
                    { value: 'default', label: '全局默认' },
                    { value: 'zh-CN', label: '简体中文 (zh-CN)' },
                    { value: 'en-US', label: 'English (en-US)' },
                    { value: 'zh-TW', label: '繁體中文 (zh-TW)' },
                    { value: 'ja-JP', label: '日本語 (ja-JP)' },
                  ]}
                />
              </Card>
            )}

            {/* Tab 1: Brand, Theme Color & Aurora Backdrop */}
            <TabsContent value="brand" className="rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sb-app-name">站点品牌名称</Label>
                  <Input
                    id="sb-app-name"
                    value={appName}
                    onChange={(e) => setAppName(e.target.value)}
                    placeholder="Xboard"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sb-support-url">客服支持链接 (可选)</Label>
                  <Input
                    id="sb-support-url"
                    value={draft.support_url ?? ''}
                    onChange={(e) => setDraft((p) => ({ ...p, support_url: e.target.value }))}
                    placeholder="https://t.me/your_support"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sb-app-desc">品牌副标题 / 登录页标语</Label>
                <Input
                  id="sb-app-desc"
                  value={appDesc}
                  onChange={(e) => setAppDesc(e.target.value)}
                  placeholder="高速、低延迟、零日志的全球网络接入服务"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sb-logo-url">品牌 Logo 图片 URL</Label>
                  <Input
                    id="sb-logo-url"
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="https://.../logo.png"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sb-favicon-url">浏览器图标 Favicon URL</Label>
                  <Input
                    id="sb-favicon-url"
                    value={draft.favicon_url ?? ''}
                    onChange={(e) => setDraft((p) => ({ ...p, favicon_url: e.target.value }))}
                    placeholder="https://.../favicon.svg"
                  />
                </div>
              </div>

              <div className="space-y-2.5 border-t border-border/70 pt-4">
                <Label>全局品牌主色调 (自动适配亮/暗模式对比度)</Label>
                <div className="flex flex-wrap items-center gap-2">
                  {BRAND_COLOR_PRESETS.map((preset) => {
                    const selected = draft.brand_color === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setDraft((p) => ({ ...p, brand_color: preset.id }))}
                        className={cn(
                          'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                          selected
                            ? 'border-brand bg-brand-soft text-foreground'
                            : 'border-border/80 hover:bg-subtle/60 text-secondary',
                        )}
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{ backgroundColor: previewDark ? preset.dark : preset.light }}
                        />
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}

                  <label className="inline-flex items-center gap-2 rounded-full border border-border/80 px-3 py-1 text-xs font-medium text-secondary cursor-pointer hover:bg-subtle/60">
                    <input
                      type="color"
                      value={customHexValue}
                      onChange={(e) => setDraft((p) => ({ ...p, brand_color: e.target.value }))}
                      className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                    />
                    <span className="font-mono">
                      {draft.brand_color?.startsWith('#') ? draft.brand_color : '自定义 #HEX'}
                    </span>
                  </label>
                </div>
              </div>

              <div className="space-y-2.5 border-t border-border/70 pt-4">
                <Label>液态玻璃折射背景预设</Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {BACKDROP_PRESETS.map((item) => {
                    const active = (draft.backdrop_preset ?? 'aurora') === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({ ...p, backdrop_preset: item.id as BackdropPreset }))
                        }
                        className={cn(
                          'rounded-xl border px-3.5 py-2.5 text-start transition-colors cursor-pointer',
                          active
                            ? 'border-brand bg-brand-soft'
                            : 'border-border/75 hover:bg-subtle/50',
                        )}
                      >
                        <p className="text-xs font-semibold text-foreground">{item.label}</p>
                        <p className="mt-0.5 text-[11px] text-secondary">{item.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {draft.backdrop_preset === 'custom' && (
                  <div className="pt-2 space-y-1.5">
                    <Label htmlFor="sb-wallpaper-url">自定义背景壁纸 URL</Label>
                    <Input
                      id="sb-wallpaper-url"
                      value={draft.backdrop_image_url ?? ''}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, backdrop_image_url: e.target.value }))
                      }
                      placeholder="https://.../aurora-wallpaper.webp"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t border-border/70 pt-4">
                <div className="flex items-center justify-between text-xs">
                  <Label>背景极光强度</Label>
                  <span className="font-semibold text-foreground tabular-nums">
                    {draft.backdrop_intensity ?? 85}%
                  </span>
                </div>
                <Slider
                  aria-label="背景极光强度"
                  min={20}
                  max={100}
                  step={5}
                  value={draft.backdrop_intensity ?? 85}
                  onValueChange={(val) => setDraft((p) => ({ ...p, backdrop_intensity: val }))}
                />
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-4">
                <div>
                  <p className="text-sm font-medium text-foreground">默认启用低透明度毛玻璃模式</p>
                  <p className="text-xs text-secondary">
                    开启后访客首次访问将采用高对比磨砂表面，仍可在顶栏个性化面板中自行切换。
                  </p>
                </div>
                <Switch
                  aria-label="默认启用低透明度毛玻璃模式"
                  checked={Boolean(draft.reduced_glass_default)}
                  onCheckedChange={(checked) =>
                    setDraft((p) => ({ ...p, reduced_glass_default: checked }))
                  }
                />
              </div>
            </TabsContent>

            {/* Tab 2: Promo Banner & Hero */}
            <TabsContent value="hero" className="rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-foreground">顶部营销活动通知条</p>
                    <p className="text-xs text-secondary">展示限时优惠码、节日大促或新线路上线公告。</p>
                  </div>
                  <Switch
                    aria-label="启用顶部营销活动条"
                    checked={Boolean(currentFields.promo_banner?.enabled)}
                    onCheckedChange={(checked) =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        promo_banner: { ...(prev.promo_banner ?? {}), enabled: checked },
                      }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>活动文案</Label>
                  <Input
                    value={currentFields.promo_banner?.text ?? ''}
                    onChange={(e) =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        promo_banner: { ...(prev.promo_banner ?? {}), text: e.target.value },
                      }))
                    }
                    placeholder="年付限时 8 折优惠码：NEWYEAR80"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>按钮文案 (可选)</Label>
                    <Input
                      value={currentFields.promo_banner?.cta_label ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          promo_banner: {
                            ...(prev.promo_banner ?? {}),
                            cta_label: e.target.value,
                          },
                        }))
                      }
                      placeholder="立即抢购"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>跳转链接 (可选)</Label>
                    <Input
                      value={currentFields.promo_banner?.cta_href ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          promo_banner: {
                            ...(prev.promo_banner ?? {}),
                            cta_href: e.target.value,
                          },
                        }))
                      }
                      placeholder="#plans 或 /register"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-4 border-t border-border/70 pt-4">
                <p className="text-sm font-semibold text-foreground">官网首屏 (Hero Stage)</p>

                <div className="space-y-1.5">
                  <Label>主标题 (每行一句，首屏支持多行轮播打字效果，留空使用系统多语言默认)</Label>
                  <Textarea
                    rows={3}
                    value={currentFields.hero?.title ?? ''}
                    onChange={(e) =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        hero: { ...(prev.hero ?? {}), title: e.target.value },
                      }))
                    }
                    placeholder={'专线级全球网络加速\n一键连通任意终端'}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>首屏副标题</Label>
                  <Textarea
                    rows={2}
                    value={currentFields.hero?.subtitle ?? ''}
                    onChange={(e) =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        hero: { ...(prev.hero ?? {}), subtitle: e.target.value },
                      }))
                    }
                    placeholder="全协议原生支持 VLESS REALITY、Hysteria2 与 Sing-box，低延迟直达全球核心机房。"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label>主行动按钮文案</Label>
                    <Input
                      value={currentFields.hero?.cta_label ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          hero: { ...(prev.hero ?? {}), cta_label: e.target.value },
                        }))
                      }
                      placeholder="立即开始"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>桌面主视觉图 URL (可选)</Label>
                    <Input
                      value={currentFields.hero?.hero_image_url ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          hero: { ...(prev.hero ?? {}), hero_image_url: e.target.value },
                        }))
                      }
                      placeholder="/assets/hero.webp"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>手机主视觉图 URL (可选)</Label>
                    <Input
                      value={currentFields.hero?.hero_mobile_image_url ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          hero: { ...(prev.hero ?? {}), hero_mobile_image_url: e.target.value },
                        }))
                      }
                      placeholder="/assets/hero-mobile.webp"
                    />
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* Tab 3: Plans Section & Bento Cards */}
            <TabsContent value="bento" className="rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="space-y-3">
                <p className="text-sm font-semibold text-foreground">精选套餐展示区</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>套餐区标题</Label>
                    <Input
                      value={currentFields.plans_section?.title ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          plans_section: { ...(prev.plans_section ?? {}), title: e.target.value },
                        }))
                      }
                      placeholder="按需选择你的高速配额"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>套餐区副标题</Label>
                    <Input
                      value={currentFields.plans_section?.subtitle ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          plans_section: {
                            ...(prev.plans_section ?? {}),
                            subtitle: e.target.value,
                          },
                        }))
                      }
                      placeholder="透明计费，即时开通，随时升级"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>主推高亮套餐</Label>
                    <Select
                      aria-label="主推高亮套餐"
                      value={
                        currentFields.plans_section?.featured_plan_id
                          ? String(currentFields.plans_section.featured_plan_id)
                          : 'NONE'
                      }
                      onValueChange={(val) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          plans_section: {
                            ...(prev.plans_section ?? {}),
                            featured_plan_id: val && val !== 'NONE' ? Number(val) : null,
                          },
                        }))
                      }
                      items={[
                        { value: 'NONE', label: '自动居中推荐' },
                        ...(plansQuery.data ?? []).map((p) => ({
                          value: String(p.id),
                          label: `#${p.id} ${p.name}`,
                        })),
                      ]}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>推荐标记文案</Label>
                    <Input
                      value={currentFields.plans_section?.featured_badge ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          plans_section: {
                            ...(prev.plans_section ?? {}),
                            featured_badge: e.target.value,
                          },
                        }))
                      }
                      placeholder="最受欢迎"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-4 border-t border-border/70 pt-4">
                <p className="text-sm font-semibold text-foreground">Bento 特性网格文案与演示配额</p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>卡片 1：全平台标题</Label>
                    <Input
                      value={currentFields.bento?.platform_title ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), platform_title: e.target.value },
                        }))
                      }
                      placeholder="一份订阅通行全端"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>卡片 1：全平台描述</Label>
                    <Input
                      value={currentFields.bento?.platform_detail ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), platform_detail: e.target.value },
                        }))
                      }
                      placeholder="自动适配桌面与移动主流客户端格式"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>卡片 2：协议栈标题</Label>
                    <Input
                      value={currentFields.bento?.protocol_title ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), protocol_title: e.target.value },
                        }))
                      }
                      placeholder="新一代抗封锁传输协议"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>卡片 2：协议栈描述</Label>
                    <Input
                      value={currentFields.bento?.protocol_detail ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), protocol_detail: e.target.value },
                        }))
                      }
                      placeholder="原生支持 REALITY、XHTTP、Hysteria2 与 TUIC"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>卡片 3：一键导入标题</Label>
                    <Input
                      value={currentFields.bento?.import_title ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), import_title: e.target.value },
                        }))
                      }
                      placeholder="零配置深度链接唤醒"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>卡片 4：实时用量标题</Label>
                    <Input
                      value={currentFields.bento?.usage_title ?? ''}
                      onChange={(e) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), usage_title: e.target.value },
                        }))
                      }
                      placeholder="流量明细秒级可查"
                    />
                  </div>
                </div>

                {/* Glisse Stepper Controls for Bento Demo Numbers */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                  <div className="rounded-xl border border-border/75 bg-subtle/35 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-secondary">演示已用 (GB)</span>
                      <strong className="text-foreground tabular-nums">{demoUsed} GB</strong>
                    </div>
                    <Stepper
                      aria-label="演示已用流量 GB"
                      min={0}
                      max={9999}
                      step={10}
                      value={demoUsed}
                      onValueChange={(v) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), demo_used_gb: v },
                        }))
                      }
                    />
                  </div>

                  <div className="rounded-xl border border-border/75 bg-subtle/35 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-secondary">演示总量 (GB)</span>
                      <strong className="text-foreground tabular-nums">{demoTotal} GB</strong>
                    </div>
                    <Stepper
                      aria-label="演示总配额 GB"
                      min={10}
                      max={9999}
                      step={50}
                      value={demoTotal}
                      onValueChange={(v) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), demo_total_gb: v },
                        }))
                      }
                    />
                  </div>

                  <div className="rounded-xl border border-border/75 bg-subtle/35 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-secondary">重置剩余天数</span>
                      <strong className="text-foreground tabular-nums">{demoReset} 天</strong>
                    </div>
                    <Stepper
                      aria-label="演示重置剩余天数"
                      min={1}
                      max={365}
                      step={1}
                      value={demoReset}
                      onValueChange={(v) =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          bento: { ...(prev.bento ?? {}), demo_reset_days: v },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* Tab 4: Drag-Sortable FAQs */}
            <TabsContent value="faq" className="rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-foreground">常见问题 (FAQ) 列表</p>
                  <p className="text-xs text-secondary">
                    留空时展示内置多语言问答；添加自定义条目后按拖拽顺序在官网展示。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {faqs.length === 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        updateLocaleFields((prev) => ({
                          ...prev,
                          faqs: DEFAULT_FAQ_TEMPLATES.map((f, i) => ({
                            ...f,
                            id: `faq-${Date.now()}-${i}`,
                          })),
                        }))
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>载入示例模板</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        faqs: [
                          ...(prev.faqs ?? []),
                          {
                            id: `faq-${Date.now()}`,
                            q: '',
                            a: '',
                          },
                        ],
                      }))
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新增问答</span>
                  </Button>
                </div>
              </div>

              {faqs.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-border py-8 text-center text-xs text-secondary">
                  当前未设置自定义 FAQ（官网将自动回退至多语言默认问答）。
                </p>
              ) : (
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragEnd={handleFaqDragEnd}
                >
                  <SortableContext
                    items={faqs.map((f) => f.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div className="space-y-3">
                      {faqs.map((item, idx) => (
                        <SortableFaqEditorCard
                          key={item.id}
                          item={item}
                          index={idx}
                          onChange={(patch) =>
                            updateLocaleFields((prev) => ({
                              ...prev,
                              faqs: (prev.faqs ?? []).map((f) =>
                                f.id === item.id ? { ...f, ...patch } : f,
                              ),
                            }))
                          }
                          onRemove={() =>
                            updateLocaleFields((prev) => ({
                              ...prev,
                              faqs: (prev.faqs ?? []).filter((f) => f.id !== item.id),
                            }))
                          }
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              )}
            </TabsContent>

            {/* Tab 5: Footer & Custom Links */}
            <TabsContent value="footer" className="rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>底部行动区标题</Label>
                  <Input
                    value={currentFields.cta_footer?.title ?? ''}
                    onChange={(e) =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        cta_footer: { ...(prev.cta_footer ?? {}), title: e.target.value },
                      }))
                    }
                    placeholder="准备好体验丝滑连接了吗？"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>底部行动按钮文案</Label>
                  <Input
                    value={currentFields.cta_footer?.cta_label ?? ''}
                    onChange={(e) =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        cta_footer: { ...(prev.cta_footer ?? {}), cta_label: e.target.value },
                      }))
                    }
                    placeholder="立即创建账号"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>页脚版权说明 (同时显示在官网与登录/注册页底部)</Label>
                <Input
                  value={draft.footer_text ?? ''}
                  onChange={(e) => setDraft((p) => ({ ...p, footer_text: e.target.value }))}
                  placeholder={`© ${new Date().getFullYear()} ${appName}. All rights reserved.`}
                />
              </div>

              <div className="space-y-3 border-t border-border/70 pt-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-foreground">页脚快捷外链</p>
                    <p className="text-xs text-secondary">例如服务条款、Telegram 频道、状态监控页。</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      updateLocaleFields((prev) => ({
                        ...prev,
                        cta_footer: {
                          ...(prev.cta_footer ?? {}),
                          links: [
                            ...(prev.cta_footer?.links ?? []),
                            { label: '', href: '' } satisfies LandingFooterLink,
                          ],
                        },
                      }))
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>添加链接</span>
                  </Button>
                </div>

                {footerLinks.length === 0 ? (
                  <p className="text-xs text-secondary">暂未配置额外页脚链接。</p>
                ) : (
                  <div className="space-y-2.5">
                    {footerLinks.map((lnk, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <Input
                          className="w-40 shrink-0"
                          placeholder="链接名称"
                          value={lnk.label}
                          onChange={(e) =>
                            updateLocaleFields((prev) => ({
                              ...prev,
                              cta_footer: {
                                ...(prev.cta_footer ?? {}),
                                links: (prev.cta_footer?.links ?? []).map((item, i) =>
                                  i === idx ? { ...item, label: e.target.value } : item,
                                ),
                              },
                            }))
                          }
                        />
                        <Input
                          className="flex-1"
                          placeholder="https://... 或 /login"
                          value={lnk.href}
                          onChange={(e) =>
                            updateLocaleFields((prev) => ({
                              ...prev,
                              cta_footer: {
                                ...(prev.cta_footer ?? {}),
                                links: (prev.cta_footer?.links ?? []).map((item, i) =>
                                  i === idx ? { ...item, href: e.target.value } : item,
                                ),
                              },
                            }))
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="移除链接"
                          onClick={() =>
                            updateLocaleFields((prev) => ({
                              ...prev,
                              cta_footer: {
                                ...(prev.cta_footer ?? {}),
                                links: (prev.cta_footer?.links ?? []).filter((_, i) => i !== idx),
                              },
                            }))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-danger" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Right: Multi-Viewport Real-Time Liquid Glass Preview Stage */}
        <div className="xl:col-span-6 xl:sticky xl:top-20 space-y-3">
          <Card className="rounded-2xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-secondary">实时多视口预览画布</span>
              <div className="flex items-center gap-2">
                <SegmentedControl<PreviewViewport>
                  size="sm"
                  aria-label="预览设备尺寸"
                  value={viewport}
                  onValueChange={setViewport}
                  items={[
                    {
                      value: 'desktop',
                      label: (
                        <span className="inline-flex items-center gap-1">
                          <Laptop className="h-3.5 w-3.5" />
                          <span>桌面</span>
                        </span>
                      ),
                    },
                    {
                      value: 'tablet',
                      label: (
                        <span className="inline-flex items-center gap-1">
                          <Tablet className="h-3.5 w-3.5" />
                          <span>平板</span>
                        </span>
                      ),
                    },
                    {
                      value: 'mobile',
                      label: (
                        <span className="inline-flex items-center gap-1">
                          <Smartphone className="h-3.5 w-3.5" />
                          <span>手机</span>
                        </span>
                      ),
                    },
                  ]}
                />

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => setPreviewDark((d) => !d)}
                  aria-label="切换预览亮暗主题"
                >
                  {previewDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                </Button>
              </div>
            </div>

            {/* Simulated Device Viewport Container */}
            <div className="flex justify-center overflow-hidden rounded-2xl border border-border/80 bg-subtle/30 p-3">
              <div
                style={
                  {
                    ...(previewTokens
                      ? {
                          '--pv-brand': previewTokens.brand,
                          '--pv-soft': previewTokens.brandSoft,
                          '--pv-fg': previewTokens.brandFg,
                        }
                      : {
                          '--pv-brand': '#0284c7',
                          '--pv-soft': 'rgba(2,132,199,0.14)',
                          '--pv-fg': '#ffffff',
                        }),
                  } as CSSProperties
                }
                className={cn(
                  'relative overflow-hidden rounded-2xl border transition-[width] duration-200',
                  viewport === 'mobile'
                    ? 'w-[340px]'
                    : viewport === 'tablet'
                      ? 'w-[520px]'
                      : 'w-full',
                  previewDark
                    ? 'border-white/12 bg-[#070d19] text-slate-100'
                    : 'border-slate-200/90 bg-[#f6f9fe] text-slate-900',
                )}
              >
                {/* Dynamic Aurora Glow Simulation inside Preview */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-56"
                  style={{
                    opacity: ((draft.backdrop_intensity ?? 85) / 100) * 0.42,
                    background:
                      'radial-gradient(circle at 22% 18%, var(--pv-brand), transparent 62%), radial-gradient(circle at 82% 28%, #6366f1, transparent 58%)',
                  }}
                />

                {/* Promo Banner */}
                {previewBanner?.enabled && previewBanner.text && (
                  <div
                    className="relative z-10 flex items-center justify-center gap-2 px-3 py-1.5 text-center text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--pv-soft)',
                      color: 'var(--pv-brand)',
                    }}
                  >
                    <span className="truncate">{previewBanner.text}</span>
                    {previewBanner.cta_label && (
                      <span className="underline font-semibold shrink-0">
                        {previewBanner.cta_label} →
                      </span>
                    )}
                  </div>
                )}

                <div className="relative z-10 max-h-[600px] overflow-y-auto p-5 space-y-6">
                  {/* Preview Top Nav */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {logoUrl && isSafeUrl(logoUrl) ? (
                        <img
                          src={logoUrl}
                          alt=""
                          className="h-6 w-6 rounded-lg object-cover"
                        />
                      ) : (
                        <span
                          className="flex h-6 w-6 items-center justify-center rounded-lg text-xs font-bold"
                          style={{
                            backgroundColor: 'var(--pv-brand)',
                            color: 'var(--pv-fg)',
                          }}
                        >
                          {appName.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <strong className="text-sm font-bold tracking-tight">{appName}</strong>
                    </div>
                    <span
                      className="rounded-full px-3 py-1 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--pv-brand)',
                        color: 'var(--pv-fg)',
                      }}
                    >
                      控制台
                    </span>
                  </div>

                  {/* Preview Hero */}
                  <div className="py-3 text-center space-y-3">
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight leading-tight">
                      {(previewHero?.title || appDesc || '高速、低延迟的全球网络接入')
                        .split('\n')[0]}
                    </h2>
                    <p
                      className={cn(
                        'mx-auto max-w-md text-xs leading-relaxed',
                        previewDark ? 'text-slate-400' : 'text-slate-600',
                      )}
                    >
                      {previewHero?.subtitle ||
                        appDesc ||
                        '支持 VLESS REALITY、Hysteria2 与全平台客户端一键订阅导入。'}
                    </p>
                    <div>
                      <span
                        className="inline-flex items-center rounded-full px-4 py-1.5 text-xs font-semibold shadow-sm"
                        style={{
                          backgroundColor: 'var(--pv-brand)',
                          color: 'var(--pv-fg)',
                        }}
                      >
                        {previewHero?.cta_label || '立即开始'}
                      </span>
                    </div>
                  </div>

                  {/* Preview Bento Grid */}
                  <div
                    className={cn(
                      'grid gap-3',
                      viewport === 'mobile' ? 'grid-cols-1' : 'grid-cols-2',
                    )}
                  >
                    <div
                      className={cn(
                        'rounded-xl border p-3.5 space-y-1',
                        previewDark
                          ? 'border-white/10 bg-white/[0.04]'
                          : 'border-slate-200/80 bg-white/75',
                      )}
                    >
                      <p className="text-xs font-bold">
                        {previewBento?.platform_title || '一份订阅通行全端'}
                      </p>
                      <p className="text-[11px] opacity-70">
                        {previewBento?.platform_detail || 'Windows / macOS / iOS / Android / Linux'}
                      </p>
                    </div>

                    <div
                      className={cn(
                        'rounded-xl border p-3.5 space-y-2',
                        previewDark
                          ? 'border-white/10 bg-white/[0.04]'
                          : 'border-slate-200/80 bg-white/75',
                      )}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold">
                          {previewBento?.usage_title || '实时配额'}
                        </span>
                        <span className="tabular-nums font-semibold" style={{ color: 'var(--pv-brand)' }}>
                          {demoUsed} / {demoTotal} GB
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-current/10">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${demoPct}%`,
                            backgroundColor: 'var(--pv-brand)',
                          }}
                        />
                      </div>
                      <p className="text-[10px] opacity-65 tabular-nums">
                        {demoReset} 天后自动重置配额
                      </p>
                    </div>
                  </div>

                  {/* Preview Plans */}
                  {visiblePlans.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-center">
                        <p className="text-sm font-bold">
                          {previewPlansSec?.title || '精选订阅方案'}
                        </p>
                        {previewPlansSec?.subtitle && (
                          <p className="text-[11px] opacity-70">{previewPlansSec.subtitle}</p>
                        )}
                      </div>
                      <div
                        className={cn(
                          'grid gap-2.5',
                          viewport === 'mobile' ? 'grid-cols-1' : 'grid-cols-3',
                        )}
                      >
                        {visiblePlans.map((p, idx) => {
                          const featured = previewPlansSec?.featured_plan_id
                            ? previewPlansSec.featured_plan_id === p.id
                            : idx === 1;
                          const price =
                            p.prices.monthly ??
                            p.prices.month_price ??
                            Object.values(p.prices)[0] ??
                            0;
                          return (
                            <div
                              key={p.id}
                              className={cn(
                                'rounded-xl border p-3 space-y-1.5',
                                previewDark
                                  ? 'border-white/10 bg-white/[0.04]'
                                  : 'border-slate-200/80 bg-white/80',
                              )}
                              style={
                                featured
                                  ? { borderColor: 'var(--pv-brand)' }
                                  : undefined
                              }
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="truncate text-xs font-bold">{p.name}</span>
                                {featured && (
                                  <span
                                    className="shrink-0 text-[10px] font-semibold"
                                    style={{ color: 'var(--pv-brand)' }}
                                  >
                                    {previewPlansSec?.featured_badge || '推荐'}
                                  </span>
                                )}
                              </div>
                              <p className="text-sm font-bold tabular-nums">
                                {formatCents(price)}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Preview FAQs */}
                  <div className="space-y-2">
                    <p className="text-xs font-bold">常见问题 ({previewFaqs.length})</p>
                    <div className="space-y-1.5">
                      {previewFaqs.slice(0, 4).map((f) => (
                        <Glass
                          key={f.id}
                          variant="clear"
                          className={cn(
                            'rounded-xl border px-3 py-2',
                            previewDark
                              ? 'border-white/10 bg-white/[0.03]'
                              : 'border-slate-200/80 bg-white/65',
                          )}
                        >
                          <p className="text-xs font-semibold">{f.q || '未命名问题'}</p>
                          {f.a && <p className="mt-0.5 text-[11px] opacity-75 line-clamp-2">{f.a}</p>}
                        </Glass>
                      ))}
                    </div>
                  </div>

                  {/* Preview Footer */}
                  <div className="border-t border-current/10 pt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-70">
                    <span>
                      {draft.footer_text ||
                        previewFooter?.copyright ||
                        `© ${new Date().getFullYear()} ${appName}`}
                    </span>
                    <div className="flex flex-wrap gap-2.5">
                      {(previewFooter?.links ?? [])
                        .filter((l) => l.label)
                        .map((l, i) => (
                          <span key={i} className="underline">
                            {l.label}
                          </span>
                        ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
