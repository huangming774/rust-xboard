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

const THEME_STORAGE_KEY = 'xboard_admin_theme';

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
  siteConfig: SiteThemeConfig;
  effectiveBackdropPreset: BackdropPreset;
  effectiveBackdropImageUrl: string | undefined;
  effectiveBackdropIntensity: number;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);

  const guestConfigQuery = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 120_000,
  });

  const siteConfig = useMemo(
    () => parseSiteThemeConfig(guestConfigQuery.data?.theme_config),
    [guestConfigQuery.data?.theme_config],
  );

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
    const tokens = computeBrandTokens(siteConfig.brand_color, theme);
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
  }, [siteConfig.brand_color, theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo(
    () => ({
      theme,
      toggleTheme,
      setTheme,
      siteConfig,
      effectiveBackdropPreset: siteConfig.backdrop_preset ?? 'aurora',
      effectiveBackdropImageUrl: siteConfig.backdrop_image_url,
      effectiveBackdropIntensity: siteConfig.backdrop_intensity ?? 85,
    }),
    [theme, toggleTheme, siteConfig],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
