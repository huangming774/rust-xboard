import {
  Checkbox as GlassCheckbox,
  ContextMenu as GlassContextMenu,
  Glass,
  Menu as GlassMenu,
  Progress as GlassProgress,
  SegmentedControl as GlassSegmentedControl,
  Slider as GlassSlider,
  Stepper as GlassStepper,
  Switch as GlassSwitch,
  TabBar as GlassTabBar,
} from 'glisse';
import {
  forwardRef,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';

/** iOS-style Liquid Glass switch: `checked` / `onCheckedChange(checked)`. Needs a label. */
export const Switch = GlassSwitch;
export const Checkbox = GlassCheckbox;
export const Slider = GlassSlider;
export const Stepper = GlassStepper;
export const Menu = GlassMenu;
export const ContextMenu = GlassContextMenu;
export const TabBar = GlassTabBar;

export type ProgressTone = 'brand' | 'warning' | 'danger' | 'success';

const TONE_FILL: Record<ProgressTone, string> = {
  brand: 'var(--brand)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
  success: 'var(--success)',
};

/**
 * Glisse progress bar, fed a 0–100 percentage (Glisse's own `max` defaults to 1).
 * `tone` recolours the fill through Glisse's `--lg-fill` property.
 */
export function Progress({
  value = 0,
  tone = 'brand',
  className,
  style,
  ...props
}: Omit<ComponentPropsWithoutRef<typeof GlassProgress>, 'value' | 'max'> & {
  value?: number;
  tone?: ProgressTone;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <GlassProgress
      className={cn('xb-field', className)}
      value={clamped}
      max={100}
      style={{ ...style, '--lg-fill': TONE_FILL[tone] } as CSSProperties}
      {...props}
    />
  );
}

export interface SegmentedItem<T extends string> {
  value: T;
  label: ReactNode;
}

/**
 * Glisse segmented control with the selected value typed to the page's own union.
 * Always give it an `aria-label`.
 */
export function SegmentedControl<T extends string>({
  items,
  value,
  onValueChange,
  className,
  style,
  ...props
}: Omit<
  ComponentPropsWithoutRef<typeof GlassSegmentedControl>,
  'items' | 'value' | 'defaultValue' | 'onValueChange'
> & {
  items: readonly SegmentedItem<T>[];
  value: T;
  onValueChange: (next: T) => void;
}) {
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null);
  const isFullWidth = Boolean(className && /\b(xb-field|w-full)\b/.test(className));
  const hasExplicitTabWidth = Boolean(
    style && '--lg-tab-width' in (style as Record<string, unknown>),
  );
  const itemsSignature = items
    .map((item) => `${item.value}:${typeof item.label === 'string' ? item.label : ''}`)
    .join('\0');
  const [tabWidth, setTabWidth] = useState<number | null>(null);

  useEffect(() => {
    const targetEl = isFullWidth ? wrapEl : hostEl;
    if (hasExplicitTabWidth || !targetEl || items.length === 0) {
      setTabWidth(null);
      return;
    }

    const measure = () => {
      if (isFullWidth) {
        if (!wrapEl) return;
        const innerWidth = wrapEl.clientWidth;
        if (innerWidth > 0) {
          setTabWidth(innerWidth / items.length);
        }
        return;
      }

      if (!hostEl) return;
      const labelNodes = hostEl.querySelectorAll<HTMLElement>('.lg-tab-labels .lg-tab-text');
      let maxLabelWidth = 0;
      labelNodes.forEach((node) => {
        maxLabelWidth = Math.max(maxLabelWidth, node.scrollWidth);
      });
      if (maxLabelWidth > 0) {
        setTabWidth(Math.max(84, Math.ceil(maxLabelWidth) + 28));
      }
    };

    measure();
    const rafId = requestAnimationFrame(measure);
    let roRafId = 0;

    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(roRafId);
      roRafId = requestAnimationFrame(measure);
    });
    resizeObserver.observe(targetEl);

    const dialog = targetEl.closest('dialog');
    let dialogObserver: MutationObserver | null = null;
    if (dialog) {
      dialogObserver = new MutationObserver(() => {
        measure();
        requestAnimationFrame(measure);
      });
      dialogObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    }

    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(roRafId);
      resizeObserver.disconnect();
      dialogObserver?.disconnect();
    };
  }, [hasExplicitTabWidth, hostEl, isFullWidth, items.length, itemsSignature, wrapEl]);

  const mergedStyle =
    tabWidth !== null
      ? ({ ...style, '--lg-tab-width': `${tabWidth}px` } as CSSProperties)
      : style;

  // Never pass width: 100% directly to .lg-segmented so bar.clientWidth always equals N * --lg-tab-width.
  const strippedClassName = className?.replace(/\b(xb-field|w-full)\b/g, '').trim() || undefined;

  const control = (
    <GlassSegmentedControl
      ref={setHostEl}
      {...props}
      className={isFullWidth ? undefined : className}
      style={mergedStyle}
      items={items.map((item) => ({ value: item.value, label: item.label }))}
      value={value}
      onValueChange={(next) => {
        const hit = items.find((item) => item.value === next);
        if (hit) onValueChange(hit.value);
      }}
    />
  );

  if (isFullWidth) {
    return (
      <div ref={setWrapEl} className={cn('block w-full min-w-0', strippedClassName)}>
        {control}
      </div>
    );
  }

  return control;
}

/**
 * A content card made of regular Liquid Glass (frosted so its text reads over anything).
 * Replaces the old opaque `.xb-surface` panels; radius comes from `.xb-card` or a `rounded-*` class.
 */
export const Card = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof Glass>>(function Card(
  { className, variant = 'regular', ...props },
  ref,
) {
  return <Glass ref={ref} variant={variant} className={cn('xb-card', className)} {...props} />;
});
