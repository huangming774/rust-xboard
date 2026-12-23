import { useEffect, useMemo, useState } from 'react';
import type { BackdropPreset } from '@/lib/site-config';
import { useTheme } from '@/providers/theme';

type BlobSpec = readonly [string, string, string, string, number];

interface PaletteModeSpec {
  base: string;
  blobs: readonly BlobSpec[];
}

const PRESET_PALETTES: Record<Exclude<BackdropPreset, 'custom'>, { light: PaletteModeSpec; dark: PaletteModeSpec }> = {
  aurora: {
    light: {
      base: '#eef3fa',
      blobs: [
        ['14%', '10%', '58%', '#38bdf8', 0.55],
        ['88%', '14%', '52%', '#818cf8', 0.42],
        ['74%', '96%', '62%', '#f0abfc', 0.32],
        ['10%', '88%', '50%', '#5eead4', 0.34],
        ['50%', '50%', '38%', '#bae6fd', 0.4],
      ],
    },
    dark: {
      base: '#060a14',
      blobs: [
        ['12%', '8%', '58%', '#0284c7', 0.5],
        ['90%', '16%', '52%', '#6366f1', 0.44],
        ['72%', '98%', '62%', '#a855f7', 0.26],
        ['8%', '90%', '50%', '#0d9488', 0.26],
        ['52%', '48%', '40%', '#1e3a8a', 0.4],
      ],
    },
  },
  emerald: {
    light: {
      base: '#edf7f4',
      blobs: [
        ['16%', '12%', '56%', '#34d399', 0.5],
        ['86%', '16%', '50%', '#2dd4bf', 0.42],
        ['76%', '92%', '58%', '#38bdf8', 0.3],
        ['12%', '88%', '48%', '#a7f3d0', 0.46],
      ],
    },
    dark: {
      base: '#05110e',
      blobs: [
        ['14%', '10%', '58%', '#059669', 0.48],
        ['88%', '18%', '52%', '#0d9488', 0.42],
        ['70%', '96%', '60%', '#0284c7', 0.26],
        ['12%', '88%', '48%', '#065f46', 0.4],
      ],
    },
  },
  twilight: {
    light: {
      base: '#f4f0fa',
      blobs: [
        ['14%', '12%', '58%', '#a78bfa', 0.52],
        ['88%', '15%', '52%', '#f472b6', 0.38],
        ['74%', '94%', '60%', '#60a5fa', 0.34],
        ['10%', '88%', '48%', '#e9d5ff', 0.48],
      ],
    },
    dark: {
      base: '#0b0716',
      blobs: [
        ['14%', '10%', '58%', '#7c3aed', 0.48],
        ['88%', '16%', '52%', '#db2777', 0.34],
        ['72%', '96%', '60%', '#2563eb', 0.28],
        ['12%', '88%', '48%', '#4c1d95', 0.42],
      ],
    },
  },
  amber: {
    light: {
      base: '#faf5ee',
      blobs: [
        ['16%', '12%', '56%', '#fbbf24', 0.45],
        ['86%', '16%', '52%', '#fb7185', 0.34],
        ['76%', '94%', '58%', '#38bdf8', 0.26],
        ['12%', '88%', '48%', '#fde68a', 0.48],
      ],
    },
    dark: {
      base: '#120c06',
      blobs: [
        ['14%', '10%', '58%', '#d97706', 0.42],
        ['88%', '16%', '52%', '#e11d48', 0.28],
        ['72%', '96%', '60%', '#0284c7', 0.22],
        ['14%', '88%', '48%', '#78350f', 0.42],
      ],
    },
  },
  minimal: {
    light: {
      base: '#f3f5f8',
      blobs: [
        ['20%', '10%', '62%', '#cbd5e1', 0.45],
        ['84%', '86%', '58%', '#94a3b8', 0.26],
      ],
    },
    dark: {
      base: '#080b12',
      blobs: [
        ['20%', '10%', '62%', '#1e293b', 0.55],
        ['84%', '86%', '58%', '#0f172a', 0.45],
      ],
    },
  },
};

function auroraDataUrl(
  preset: Exclude<BackdropPreset, 'custom'>,
  mode: 'light' | 'dark',
  intensityPercent: number,
): string {
  const { base, blobs } = (PRESET_PALETTES[preset] ?? PRESET_PALETTES.aurora)[mode];
  const scale = Math.max(0.2, Math.min(1.2, intensityPercent / 85));
  const gradients = blobs
    .map(
      ([cx, cy, r, color, opacity], index) =>
        `<radialGradient id="g${index}" cx="${cx}" cy="${cy}" r="${r}">` +
        `<stop offset="0" stop-color="${color}" stop-opacity="${Math.min(0.95, opacity * scale).toFixed(3)}"/>` +
        `<stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`,
    )
    .join('');
  const layers = blobs
    .map((_, index) => `<rect width="1600" height="1000" fill="url(#g${index})"/>`)
    .join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">` +
    `<defs>${gradients}</defs><rect width="1600" height="1000" fill="${base}"/>${layers}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Fixed, decorative, viewport-filling backdrop that every piece of Liquid Glass refracts. */
export function AppBackdrop() {
  const {
    theme,
    effectiveBackdropPreset,
    effectiveBackdropImageUrl,
    effectiveBackdropIntensity,
  } = useTheme();
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [effectiveBackdropImageUrl]);

  const useCustomImage =
    effectiveBackdropPreset === 'custom' &&
    Boolean(effectiveBackdropImageUrl) &&
    !imageFailed;

  const fallbackPreset =
    effectiveBackdropPreset === 'custom' ? 'aurora' : effectiveBackdropPreset;

  const svgSrc = useMemo(
    () => auroraDataUrl(fallbackPreset, theme, effectiveBackdropIntensity),
    [fallbackPreset, theme, effectiveBackdropIntensity],
  );

  return (
    <img
      data-glisse-backdrop=""
      src={useCustomImage ? effectiveBackdropImageUrl : svgSrc}
      onError={() => setImageFailed(true)}
      alt=""
      aria-hidden="true"
      className="xb-backdrop"
      style={
        useCustomImage
          ? { opacity: Math.max(0.25, Math.min(1, effectiveBackdropIntensity / 100)) }
          : undefined
      }
    />
  );
}
