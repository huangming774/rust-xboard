import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { apiClient, unwrapEnvelope } from '@/api/client';
import {
  type BackdropPreset,
  computeBrandTokens,
  parseSiteThemeConfig,
  type SiteThemeConfig,
} from '@/lib/site-config';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'xboard_theme';
const APPEARANCE_PREFS_STORAGE_KEY = 'xboard_appearance_prefs';

export interface UserAppearancePrefs {
  brandColor?: string | null;
  backdropPreset?: BackdropPreset | null;
  backdropIntensity?: number | null;
  reducedGlass?: boolean | null;
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // ignore
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readInitialPrefs(): UserAppearancePrefs {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as UserAppearancePrefs;
    }
  } catch {
    // ignore
  }
  return {};
}

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
  siteConfig: SiteThemeConfig;
  userPrefs: UserAppearancePrefs;
  updateUserPrefs: (patch: Partial<UserAppearancePrefs>) => void;
  resetUserPrefs: () => void;
  effectiveBrandColor: string | undefined;
  effectiveBackdropPreset: BackdropPreset;
  effectiveBackdropImageUrl: string | undefined;
  effectiveBackdropIntensity: number;
  effectiveReducedGlass: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);
  const [userPrefs, setUserPrefs] = useState<UserAppearancePrefs>(readInitialPrefs);

  const guestConfigQuery = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 300_000,
  });

  const siteConfig = useMemo(
    () => parseSiteThemeConfig(guestConfigQuery.data?.theme_config),
    [guestConfigQuery.data?.theme_config],
  );

  const effectiveBrandColor = userPrefs.brandColor || siteConfig.brand_color;
  const effectiveBackdropPreset: BackdropPreset =
    userPrefs.backdropPreset || siteConfig.backdrop_preset || 'aurora';
  const effectiveBackdropImageUrl = siteConfig.backdrop_image_url;
  const effectiveBackdropIntensity =
    userPrefs.backdropIntensity ?? siteConfig.backdrop_intensity ?? 85;
  const effectiveReducedGlass =
    userPrefs.reducedGlass ?? siteConfig.reduced_glass_default ?? false;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (effectiveReducedGlass) {
      root.setAttribute('data-reduced-glass', 'true');
    } else {
      root.removeAttribute('data-reduced-glass');
    }
  }, [effectiveReducedGlass]);

  useEffect(() => {
    const root = document.documentElement;
    const tokens = computeBrandTokens(effectiveBrandColor, theme);
    if (tokens) {
      root.style.setProperty('--brand', tokens.brand);
      root.style.setProperty('--brand-hover', tokens.brandHover);
      root.style.setProperty('--brand-soft', tokens.brandSoft);
      root.style.setProperty('--brand-fg', tokens.brandFg);
      root.style.setProperty('--lg-fill', tokens.brand);
      root.style.setProperty('--lg-on', tokens.brand);
    } else {
      root.style.removeProperty('--brand');
      root.style.removeProperty('--brand-hover');
      root.style.removeProperty('--brand-soft');
      root.style.removeProperty('--brand-fg');
      root.style.removeProperty('--lg-fill');
      root.style.removeProperty('--lg-on');
    }
  }, [effectiveBrandColor, theme]);

  useEffect(() => {
    if (!siteConfig.favicon_url) return;
    let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = siteConfig.favicon_url;
  }, [siteConfig.favicon_url]);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const updateUserPrefs = useCallback((patch: Partial<UserAppearancePrefs>) => {
    setUserPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(APPEARANCE_PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const resetUserPrefs = useCallback(() => {
    setUserPrefs({});
    try {
      window.localStorage.removeItem(APPEARANCE_PREFS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const value = useMemo(
    () => ({
      theme,
      toggleTheme,
      setTheme,
      siteConfig,
      userPrefs,
      updateUserPrefs,
      resetUserPrefs,
      effectiveBrandColor,
      effectiveBackdropPreset,
      effectiveBackdropImageUrl,
      effectiveBackdropIntensity,
      effectiveReducedGlass,
    }),
    [
      theme,
      toggleTheme,
      setTheme,
      siteConfig,
      userPrefs,
      updateUserPrefs,
      resetUserPrefs,
      effectiveBrandColor,
      effectiveBackdropPreset,
      effectiveBackdropImageUrl,
      effectiveBackdropIntensity,
      effectiveReducedGlass,
    ],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
