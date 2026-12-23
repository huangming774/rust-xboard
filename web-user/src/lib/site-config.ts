export type BackdropPreset = 'aurora' | 'emerald' | 'twilight' | 'amber' | 'minimal' | 'custom';

export interface BrandColorPreset {
  id: string;
  labelKey: string;
  light: string;
  lightHover: string;
  dark: string;
  darkHover: string;
}

export const BRAND_COLOR_PRESETS: readonly BrandColorPreset[] = [
  {
    id: 'ocean',
    labelKey: 'appearance.color.ocean',
    light: '#0369a1',
    lightHover: '#075985',
    dark: '#38bdf8',
    darkHover: '#7dd3fc',
  },
  {
    id: 'royal',
    labelKey: 'appearance.color.royal',
    light: '#2563eb',
    lightHover: '#1d4ed8',
    dark: '#60a5fa',
    darkHover: '#93c5fd',
  },
  {
    id: 'emerald',
    labelKey: 'appearance.color.emerald',
    light: '#047857',
    lightHover: '#065f46',
    dark: '#34d399',
    darkHover: '#6ee7b7',
  },
  {
    id: 'violet',
    labelKey: 'appearance.color.violet',
    light: '#6d28d9',
    lightHover: '#5b21b6',
    dark: '#a78bfa',
    darkHover: '#c4b5fd',
  },
  {
    id: 'amber',
    labelKey: 'appearance.color.amber',
    light: '#b45309',
    lightHover: '#92400e',
    dark: '#fbbf24',
    darkHover: '#fcd34d',
  },
  {
    id: 'rose',
    labelKey: 'appearance.color.rose',
    light: '#be123c',
    lightHover: '#9f1239',
    dark: '#fb7185',
    darkHover: '#fda4af',
  },
  {
    id: 'graphite',
    labelKey: 'appearance.color.graphite',
    light: '#334155',
    lightHover: '#1e293b',
    dark: '#94a3b8',
    darkHover: '#cbd5e1',
  },
] as const;

export interface LandingFaqItem {
  id: string;
  q: string;
  a: string;
}

export interface LandingFooterLink {
  label: string;
  href: string;
}

export interface LandingPromoBanner {
  enabled?: boolean;
  text?: string;
  cta_label?: string;
  cta_href?: string;
}

export interface LandingHeroConfig {
  title?: string;
  subtitle?: string;
  cta_label?: string;
  hero_image_url?: string;
  hero_mobile_image_url?: string;
}

export interface LandingBentoConfig {
  platform_title?: string;
  platform_detail?: string;
  protocol_title?: string;
  protocol_detail?: string;
  import_title?: string;
  import_detail?: string;
  usage_title?: string;
  usage_detail?: string;
  demo_used_gb?: number;
  demo_total_gb?: number;
  demo_reset_days?: number;
}

export interface LandingPlansSectionConfig {
  title?: string;
  subtitle?: string;
  featured_plan_id?: number | null;
  featured_badge?: string;
}

export interface LandingCtaFooterConfig {
  title?: string;
  cta_label?: string;
  copyright?: string;
  links?: LandingFooterLink[];
}

export interface LandingLocaleFields {
  promo_banner?: LandingPromoBanner;
  hero?: LandingHeroConfig;
  bento?: LandingBentoConfig;
  plans_section?: LandingPlansSectionConfig;
  faqs?: LandingFaqItem[];
  cta_footer?: LandingCtaFooterConfig;
}

export interface LandingPageConfig extends LandingLocaleFields {
  locale_overrides?: Record<string, LandingLocaleFields>;
}

export interface SiteThemeConfig {
  /** Preset ID (`ocean`, `royal`, `emerald`, ...) or custom `#RRGGBB` hex string. */
  brand_color?: string;
  backdrop_preset?: BackdropPreset;
  backdrop_image_url?: string;
  /** 20..=100, default 85 */
  backdrop_intensity?: number;
  reduced_glass_default?: boolean;
  favicon_url?: string;
  footer_text?: string;
  support_url?: string;
  landing?: LandingPageConfig;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isSafeUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return true;
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function parseSiteThemeConfig(raw: unknown): SiteThemeConfig {
  if (!isObject(raw)) return {};
  const out: SiteThemeConfig = {};
  if (typeof raw.brand_color === 'string' && raw.brand_color.trim()) {
    out.brand_color = raw.brand_color.trim();
  }
  const presets: BackdropPreset[] = ['aurora', 'emerald', 'twilight', 'amber', 'minimal', 'custom'];
  if (typeof raw.backdrop_preset === 'string' && presets.includes(raw.backdrop_preset as BackdropPreset)) {
    out.backdrop_preset = raw.backdrop_preset as BackdropPreset;
  }
  if (typeof raw.backdrop_image_url === 'string' && isSafeUrl(raw.backdrop_image_url)) {
    out.backdrop_image_url = raw.backdrop_image_url.trim();
  }
  if (typeof raw.backdrop_intensity === 'number' && Number.isFinite(raw.backdrop_intensity)) {
    out.backdrop_intensity = Math.max(20, Math.min(100, Math.round(raw.backdrop_intensity)));
  }
  if (typeof raw.reduced_glass_default === 'boolean') {
    out.reduced_glass_default = raw.reduced_glass_default;
  }
  if (typeof raw.favicon_url === 'string' && isSafeUrl(raw.favicon_url)) {
    out.favicon_url = raw.favicon_url.trim();
  }
  if (typeof raw.footer_text === 'string') {
    out.footer_text = raw.footer_text.trim();
  }
  if (typeof raw.support_url === 'string' && isSafeUrl(raw.support_url)) {
    out.support_url = raw.support_url.trim();
  }
  if (isObject(raw.landing)) {
    out.landing = raw.landing as LandingPageConfig;
  }
  return out;
}

/** Resolves effective landing fields for a specific locale, merging locale_overrides on top of base landing config. */
export function resolveLandingForLocale(
  landing: LandingPageConfig | undefined,
  locale: string,
): LandingLocaleFields {
  if (!landing) return {};
  const override = landing.locale_overrides?.[locale];
  if (!override) return landing;
  return {
    promo_banner: { ...landing.promo_banner, ...override.promo_banner },
    hero: { ...landing.hero, ...override.hero },
    bento: { ...landing.bento, ...override.bento },
    plans_section: { ...landing.plans_section, ...override.plans_section },
    faqs: override.faqs && override.faqs.length > 0 ? override.faqs : landing.faqs,
    cta_footer: { ...landing.cta_footer, ...override.cta_footer },
  };
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const raw = m[1]!;
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixRgb(a: [number, number, number], b: [number, number, number], weightB: number): [number, number, number] {
  const wA = 1 - weightB;
  return [a[0] * wA + b[0] * weightB, a[1] * wA + b[1] * weightB, a[2] * wA + b[2] * weightB];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const chan = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

export interface ComputedBrandTokens {
  brand: string;
  brandHover: string;
  brandSoft: string;
  brandFg: string;
}

export function computeBrandTokens(
  colorSpec: string | undefined,
  mode: 'light' | 'dark',
): ComputedBrandTokens | null {
  if (!colorSpec) return null;
  const preset = BRAND_COLOR_PRESETS.find((p) => p.id === colorSpec);
  if (preset) {
    const primary = mode === 'dark' ? preset.dark : preset.light;
    const hover = mode === 'dark' ? preset.darkHover : preset.lightHover;
    const rgb = parseHexRgb(primary)!;
    const lum = relativeLuminance(rgb);
    return {
      brand: primary,
      brandHover: hover,
      brandSoft: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${mode === 'dark' ? 0.16 : 0.11})`,
      brandFg: lum > 0.36 ? '#051324' : '#ffffff',
    };
  }

  const customRgb = parseHexRgb(colorSpec);
  if (!customRgb) return null;
  const adjusted =
    mode === 'dark' && relativeLuminance(customRgb) < 0.18
      ? mixRgb(customRgb, [255, 255, 255], 0.38)
      : mode === 'light' && relativeLuminance(customRgb) > 0.52
        ? mixRgb(customRgb, [10, 18, 34], 0.32)
        : customRgb;
  const hoverRgb =
    mode === 'dark'
      ? mixRgb(adjusted, [255, 255, 255], 0.22)
      : mixRgb(adjusted, [0, 0, 0], 0.18);
  const hex = rgbToHex(adjusted[0], adjusted[1], adjusted[2]);
  const lum = relativeLuminance(adjusted);
  return {
    brand: hex,
    brandHover: rgbToHex(hoverRgb[0], hoverRgb[1], hoverRgb[2]),
    brandSoft: `rgba(${Math.round(adjusted[0])}, ${Math.round(adjusted[1])}, ${Math.round(adjusted[2])}, ${mode === 'dark' ? 0.16 : 0.11})`,
    brandFg: lum > 0.36 ? '#051324' : '#ffffff',
  };
}
