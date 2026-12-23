import { Glass } from 'glisse';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';

export interface BulkDockAction {
  key: string;
  label: string;
  icon?: ReactNode;
  variant?: 'default' | 'outline' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  onClick: () => void;
}

export function BulkActionDock({
  count,
  unit = '项',
  actions,
  onClear,
}: {
  count: number;
  unit?: string;
  actions: readonly BulkDockAction[];
  onClear: () => void;
}) {
  if (count <= 0) return null;

  return (
    <div className="xb-floating-bulk-dock" role="toolbar" aria-label="批量操作栏">
      <Glass
        variant="regular"
        className="flex flex-wrap items-center gap-2 rounded-full px-4 py-2 shadow-xl"
      >
        <span className="pe-1 text-xs font-semibold text-foreground tabular-nums">
          已选 <strong className="text-brand">{count}</strong> {unit}
        </span>

        <span className="h-4 w-px bg-border/80" aria-hidden="true" />

        {actions.map((action) => (
          <Button
            key={action.key}
            type="button"
            size="sm"
            variant={action.variant ?? 'outline'}
            disabled={action.disabled}
            loading={action.loading}
            onClick={action.onClick}
          >
            {action.icon}
            <span>{action.label}</span>
          </Button>
        ))}

        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onClear}
          aria-label="取消选择"
        >
          <X className="h-3.5 w-3.5" />
          <span>取消</span>
        </Button>
      </Glass>
    </div>
  );
}
