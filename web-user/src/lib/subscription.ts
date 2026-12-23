import type { Schemas } from '@/api/client';
import { PLAN_PERIOD_KEYS, type PlanPeriodKey } from '@/lib/format';

interface AvailablePeriod {
  key: PlanPeriodKey;
  priceCents: number;
}

export function getAvailablePeriods(plan: Schemas['PublicPlanDto'], reset = false): AvailablePeriod[] {
  const list: AvailablePeriod[] = [];
  for (const key of PLAN_PERIOD_KEYS) {
    if ((key === 'reset_price') !== reset) continue;
    const val = plan[key];
    if (typeof val === 'number' && val >= 0) {
      list.push({ key, priceCents: val });
    }
  }
  return list;
}

export function subscriptionActions(sub?: Schemas['UserSubscribeDto']) {
  const current = sub?.plan;
  const active = !!sub && (sub.expired_at == null || sub.expired_at > Date.now() / 1000);
  const canRenew = current && current.renew && getAvailablePeriods(current).length > 0 &&
    ((current.show && current.sell) || (active && sub.u + sub.d < sub.transfer_enable));
  const canReset = current && active && sub.transfer_enable > 0 && getAvailablePeriods(current, true).length > 0;
  return { current, canRenew: !!canRenew, canReset: !!canReset };
}
