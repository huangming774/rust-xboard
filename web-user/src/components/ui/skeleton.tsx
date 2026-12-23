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

export function QuotaCardSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12" role="status" aria-busy="true">
      <Glass variant="regular" className="xb-card flex flex-col justify-between gap-7 rounded-2xl p-6 sm:p-7 lg:col-span-7">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2.5">
            <GlassSkeleton className="h-3.5 w-20" />
            <GlassSkeleton className="h-7 w-44" />
          </div>
          <div className="space-y-2 text-end">
            <GlassSkeleton className="ms-auto h-3.5 w-16" />
            <GlassSkeleton className="h-5 w-28" />
          </div>
        </div>
        <div className="flex items-center gap-6">
          <GlassSkeleton className="h-28 w-28 shrink-0 rounded-full" />
          <div className="flex-1 space-y-3">
            <GlassSkeleton className="h-9 w-36" />
            <GlassSkeleton className="h-2.5 w-full rounded-full" />
            <div className="flex justify-between gap-2">
              <GlassSkeleton className="h-3.5 w-28" />
              <GlassSkeleton className="h-3.5 w-24" />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 border-t border-border/70 pt-4">
          <GlassSkeleton className="h-10 w-32" />
          <GlassSkeleton className="h-10 w-32" />
        </div>
      </Glass>

      <Glass variant="regular" className="xb-card flex flex-col justify-between gap-5 rounded-2xl p-6 sm:p-7 lg:col-span-5">
        <div className="space-y-3">
          <GlassSkeleton className="h-6 w-36" />
          <GlassSkeleton className="h-4 w-full" />
          <div className="flex gap-2.5 pt-2">
            <GlassSkeleton className="h-10 flex-1 rounded-full" />
            <GlassSkeleton className="h-10 w-28 rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {Array.from({ length: 6 }).map((_, i) => (
            <GlassSkeleton key={i} className="h-13 rounded-xl" />
          ))}
        </div>
      </Glass>
    </div>
  );
}

export function StatStripSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3" role="status" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <Glass key={i} variant="regular" className="xb-card flex items-center justify-between rounded-2xl p-5">
          <div className="space-y-2.5">
            <GlassSkeleton className="h-3.5 w-20" />
            <GlassSkeleton className="h-7 w-14" />
          </div>
          <GlassSkeleton className="h-10 w-10 rounded-xl" />
        </Glass>
      ))}
    </div>
  );
}

export function ChartSkeleton({ heightClass = 'h-44' }: { heightClass?: string }) {
  return (
    <Glass variant="regular" className="xb-card space-y-5 rounded-2xl p-5 sm:p-7" role="status" aria-busy="true">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <GlassSkeleton className="h-3.5 w-28" />
          <GlassSkeleton className="h-7 w-36" />
        </div>
        <GlassSkeleton className="h-8 w-44 rounded-full" />
      </div>
      <GlassSkeleton className={cn('w-full rounded-2xl', heightClass)} />
    </Glass>
  );
}

export function PlanGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3" role="status" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <Glass key={i} variant="regular" className="xb-card flex flex-col justify-between gap-6 rounded-2xl p-6">
          <div className="space-y-3">
            <GlassSkeleton className="h-6 w-36" />
            <GlassSkeleton className="h-10 w-28" />
            <GlassSkeleton className="h-4 w-full" />
            <GlassSkeleton className="h-4 w-4/5" />
          </div>
          <GlassSkeleton className="h-10 w-full rounded-full" />
        </Glass>
      ))}
    </div>
  );
}

export function TableRowsSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <Glass variant="regular" className="xb-card overflow-hidden rounded-2xl p-5" role="status" aria-busy="true">
      <div className="space-y-3.5">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="grid gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, c) => (
              <GlassSkeleton key={c} className="h-5 w-full" />
            ))}
          </div>
        ))}
      </div>
    </Glass>
  );
}
