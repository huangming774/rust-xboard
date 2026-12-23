import { Glass } from 'glisse';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function GlassSkeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('xb-skeleton rounded-xl bg-foreground/[0.06] dark:bg-foreground/[0.08]', className)}
      {...props}
    />
  );
}

export function AdminKpiGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" role="status" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <Glass key={i} variant="regular" className="xb-card space-y-3 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <GlassSkeleton className="h-3.5 w-24" />
            <GlassSkeleton className="h-9 w-9 rounded-xl" />
          </div>
          <GlassSkeleton className="h-8 w-32" />
          <GlassSkeleton className="h-3.5 w-40" />
        </Glass>
      ))}
    </div>
  );
}

export function AdminChartSkeleton({ heightClass = 'h-64' }: { heightClass?: string }) {
  return (
    <Glass variant="regular" className="xb-card space-y-4 rounded-2xl p-5 sm:p-6" role="status" aria-busy="true">
      <div className="flex items-center justify-between gap-3">
        <GlassSkeleton className="h-5 w-36" />
        <GlassSkeleton className="h-8 w-44 rounded-full" />
      </div>
      <GlassSkeleton className={cn('w-full rounded-2xl', heightClass)} />
    </Glass>
  );
}

export function TableSkeletonRows({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }).map((__, c) => (
            <td key={c} className="px-4 py-3.5">
              <GlassSkeleton className="h-4 w-full max-w-36" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
