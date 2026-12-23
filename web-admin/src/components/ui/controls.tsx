import {
  Checkbox as GlassCheckbox,
  Combobox as GlassCombobox,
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
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';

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

interface TabItem {
  value: string;
  label: string;
  disabled?: boolean;
}

interface TabsContextValue {
  value: string;
  items: TabItem[];
  onValueChange: (next: string) => void;
}

const TabsContext = createContext<TabsContextValue | null>(null);

export interface TabsProps extends HTMLAttributes<HTMLDivElement> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (next: string) => void;
}

export function Tabs({
  value,
  defaultValue,
  onValueChange,
  children,
  ...props
}: TabsProps) {
  const list = Children.toArray(children).find(
    (child): child is ReactElement<TabsListProps> => isValidElement(child) && child.type === TabsList,
  );
  const items = list
    ? Children.toArray(list.props.children).flatMap((child): TabItem[] => {
        if (!isValidElement(child) || child.type !== TabsTrigger) return [];
        const trigger = child as ReactElement<TabsTriggerProps>;
        return [{ value: trigger.props.value, label: trigger.props.children, disabled: trigger.props.disabled }];
      })
    : [];
  const [internalValue, setInternalValue] = useState(defaultValue ?? items[0]?.value ?? '');
  const selected = value ?? internalValue;
  return (
    <TabsContext.Provider
      value={{
        value: selected,
        items,
        onValueChange: (next) => {
          if (value === undefined) setInternalValue(next);
          onValueChange?.(next);
        },
      }}
    >
      <div {...props}>{children}</div>
    </TabsContext.Provider>
  );
}

export interface TabsListProps extends HTMLAttributes<HTMLDivElement> {}

export function TabsList({ className, children: _children, 'aria-label': label = '设置分区', ...props }: TabsListProps) {
  const context = useContext(TabsContext);
  if (!context) return null;

  return (
    <div {...props} className={cn('xb-tabs-list', className)} data-many={context.items.length > 2 ? '' : undefined}>
      <GlassSegmentedControl
        aria-label={label}
        className="xb-tabs-segments"
        items={context.items}
        value={context.value}
        onValueChange={context.onValueChange}
      />
      <GlassCombobox
        aria-label={label}
        className="xb-tabs-select xb-dropdown"
        readOnly
        items={context.items}
        value={context.value}
        onValueChange={(next) => {
          if (next) context.onValueChange(next);
        }}
      />
    </div>
  );
}

export interface TabsTriggerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  value: string;
  children: string;
  disabled?: boolean;
}

export function TabsTrigger(_props: TabsTriggerProps) {
  return null;
}

export interface TabsContentProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
}

export function TabsContent({ value, ...props }: TabsContentProps) {
  const context = useContext(TabsContext);
  if (!context || context.value !== value) return null;
  return <Glass variant="regular" {...props} />;
}

export interface SegmentedItem<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export function SegmentedControl<T extends string>({
  items,
  value,
  onValueChange,
  className,
  style,
  ...props
}: Omit<ComponentPropsWithoutRef<typeof GlassSegmentedControl>, 'items' | 'value' | 'defaultValue' | 'onValueChange'> & {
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

  const strippedClassName = isFullWidth
    ? className?.replace(/\b(xb-field|w-full)\b/g, '').trim() || undefined
    : className?.replace(/\bmax-w-full\b/g, '').trim() || undefined;

  const control = (
    <GlassSegmentedControl
      ref={setHostEl}
      {...props}
      className={isFullWidth ? undefined : strippedClassName}
      style={mergedStyle}
      items={items.map((item) => ({ value: item.value, label: item.label, disabled: item.disabled }))}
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

export function Card({ className, variant = 'regular', ...props }: ComponentPropsWithoutRef<typeof Glass>) {
  return <Glass variant={variant} className={cn('xb-card', className)} {...props} />;
}
