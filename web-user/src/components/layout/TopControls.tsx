import { Moon, Palette, RotateCcw, Search, Sun } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { SegmentedControl, Slider, Switch } from '@/components/ui/controls';
import { Modal } from '@/components/ui/dialog';
import { Select } from '@/components/ui/input';
import { type BackdropPreset, BRAND_COLOR_PRESETS } from '@/lib/site-config';
import { cn } from '@/lib/utils';
import { SUPPORTED_LOCALES } from '@/locales/ui';
import { useI18n } from '@/providers/i18n';
import { useTheme } from '@/providers/theme';

export const OPEN_COMMAND_PALETTE_EVENT = 'xboard:open-command-palette';
export const OPEN_DASHBOARD_CUSTOMIZER_EVENT = 'xboard:open-dashboard-customizer';

export function triggerCommandPalette() {
  window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
}

const BACKDROP_CHOICES: readonly { id: BackdropPreset; key: string }[] = [
  { id: 'aurora', key: 'appearance.backdrop.aurora' },
  { id: 'emerald', key: 'appearance.backdrop.emerald' },
  { id: 'twilight', key: 'appearance.backdrop.twilight' },
  { id: 'amber', key: 'appearance.backdrop.amber' },
  { id: 'minimal', key: 'appearance.backdrop.minimal' },
];

export function TopControls({
  className,
  hideTheme = false,
  showSearch = false,
  showAppearance = false,
}: {
  className?: string;
  hideTheme?: boolean;
  showSearch?: boolean;
  showAppearance?: boolean;
}) {
  const { locale, setLocale, locales, t } = useI18n();
  const {
    theme,
    toggleTheme,
    setTheme,
    userPrefs,
    updateUserPrefs,
    resetUserPrefs,
    effectiveBrandColor,
    effectiveBackdropPreset,
    effectiveBackdropIntensity,
    effectiveReducedGlass,
  } = useTheme();
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const themeLabel = theme === 'dark' ? t('theme.light') : t('theme.dark');

  return (
    <div className={cn('flex items-center gap-2', className)}>
      {showSearch && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          icon={<Search />}
          onClick={triggerCommandPalette}
          aria-label={t('cmd.openLabel')}
        >
          <span className="hidden sm:inline">{t('cmd.triggerShort')}</span>
          <kbd className="hidden md:inline-block rounded bg-subtle/80 px-1.5 py-0.5 font-sans text-[11px] text-secondary">
            ⌘K
          </kbd>
        </Button>
      )}

      <Select
        aria-label="Language / 语言"
        size="md"
        className="xb-locale-select"
        items={SUPPORTED_LOCALES.map((code) => ({ value: code, label: locales[code] }))}
        value={locale}
        onValueChange={(next) => {
          const code = SUPPORTED_LOCALES.find((candidate) => candidate === next);
          if (code) setLocale(code);
        }}
      />

      {showAppearance && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          icon={<Palette />}
          onClick={() => setAppearanceOpen(true)}
          aria-label={t('appearance.title')}
          title={t('appearance.title')}
        />
      )}

      {!hideTheme && (
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
          icon={theme === 'dark' ? <Sun /> : <Moon />}
        />
      )}

      {showAppearance && (
        <Modal
          open={appearanceOpen}
          onOpenChange={setAppearanceOpen}
          width="md"
          title={t('appearance.title')}
          footer={
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<RotateCcw />}
              onClick={resetUserPrefs}
            >
              {t('appearance.resetDefault')}
            </Button>
          }
        >
          <div className="space-y-5 text-sm">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-secondary">{t('appearance.mode')}</p>
              <SegmentedControl
                aria-label={t('appearance.mode')}
                className="xb-field"
                value={theme}
                onValueChange={(m) => setTheme(m)}
                items={[
                  { value: 'light', label: t('theme.light') },
                  { value: 'dark', label: t('theme.dark') },
                ]}
              />
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-secondary">{t('appearance.accentColor')}</p>
              <div className="flex flex-wrap gap-2.5">
                {BRAND_COLOR_PRESETS.map((preset) => {
                  const swatch = theme === 'dark' ? preset.dark : preset.light;
                  const active = (effectiveBrandColor ?? 'ocean') === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => updateUserPrefs({ brandColor: preset.id })}
                      className={cn(
                        'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                        active
                          ? 'border-brand bg-brand-soft text-foreground'
                          : 'border-border/80 hover:bg-subtle/50 text-secondary',
                      )}
                    >
                      <span
                        className="h-3.5 w-3.5 rounded-full"
                        style={{ backgroundColor: swatch }}
                        aria-hidden="true"
                      />
                      <span>{t(preset.labelKey)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-secondary">{t('appearance.backdrop')}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {BACKDROP_CHOICES.map((item) => {
                  const active = effectiveBackdropPreset === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => updateUserPrefs({ backdropPreset: item.id })}
                      className={cn(
                        'rounded-xl border px-3 py-2 text-xs font-medium text-start transition-colors cursor-pointer',
                        active
                          ? 'border-brand bg-brand-soft text-brand'
                          : 'border-border/80 hover:bg-subtle/50 text-secondary',
                      )}
                    >
                      {t(item.key)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-secondary">{t('appearance.glowIntensity')}</span>
                <span className="font-medium text-foreground tabular-nums">
                  {effectiveBackdropIntensity}%
                </span>
              </div>
              <Slider
                aria-label={t('appearance.glowIntensity')}
                min={20}
                max={100}
                step={5}
                value={effectiveBackdropIntensity}
                onValueChange={(v) => updateUserPrefs({ backdropIntensity: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t('appearance.reducedGlass')}</p>
                <p className="text-xs text-secondary">{t('appearance.reducedGlassHint')}</p>
              </div>
              <Switch
                aria-label={t('appearance.reducedGlass')}
                checked={effectiveReducedGlass}
                onCheckedChange={(checked) =>
                  updateUserPrefs({
                    reducedGlass: checked,
                    ...(userPrefs ? {} : {}),
                  })
                }
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
