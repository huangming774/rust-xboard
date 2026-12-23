import {
  Dialog as GlassDialog,
  Modal as GlassModal,
  Sheet as GlassSheet,
  type SheetSnapPoint,
} from 'glisse';
import {
  type ComponentPropsWithoutRef,
  type CSSProperties,
  useEffect,
  useState,
} from 'react';

/**
 * Overlays are Glisse's native `<dialog>`s, opened in the top layer: never give them a z-index or
 * wrap them in a portal.
 */
export const ConfirmDialog = GlassDialog;
export const Sheet = GlassSheet;

export type ModalWidth = 'sm' | 'md' | 'lg' | 'xl' | '2xl';

const MODAL_WIDTH: Record<ModalWidth, string> = {
  sm: '24rem',
  md: '28rem',
  lg: '32rem',
  xl: '40rem',
  '2xl': '48rem',
};

function useIsCompactViewport(breakpoint = 640): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < breakpoint : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [breakpoint]);
  return compact;
}

export function Modal({
  width = 'md',
  style,
  mobileSheet = true,
  snapPoints,
  footer,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof GlassModal> & {
  width?: ModalWidth;
  /** On phones (< 640px), automatically renders as an iOS 26 draggable Liquid Glass bottom Sheet. */
  mobileSheet?: boolean;
  snapPoints?: SheetSnapPoint[];
}) {
  const compact = useIsCompactViewport(640);
  if (mobileSheet && compact) {
    return (
      <GlassSheet
        open={props.open}
        defaultOpen={props.defaultOpen}
        onOpenChange={props.onOpenChange}
        title={props.title}
        action={props.action}
        closeButton={props.closeButton ?? true}
        dismissible={props.dismissible}
        handle
        snapPoints={snapPoints ?? [0.65, 0.92]}
      >
        <div className="space-y-4">
          {children}
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border/70 pt-3">{footer}</div>}
        </div>
      </GlassSheet>
    );
  }

  return (
    <GlassModal
      footer={footer}
      style={{ ...style, '--lg-modal-width': MODAL_WIDTH[width] } as CSSProperties}
      {...props}
    >
      {children}
    </GlassModal>
  );
}

export { ModalBody, ModalClose, ModalFooter, ModalHeader, ModalTitle } from 'glisse';
