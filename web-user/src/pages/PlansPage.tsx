import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Glass, RadioGroup } from 'glisse';
import { Check, Copy, CreditCard, Tag } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ApiRequestError, apiClient, type Schemas, unwrapEnvelope } from '@/api/client';
import { QueryFailure } from '@/components/QueryFailure';
import { Button } from '@/components/ui/button';
import { Card, ContextMenu, SegmentedControl } from '@/components/ui/controls';
import { Modal } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PlanGridSkeleton } from '@/components/ui/skeleton';
import { formatBytes, formatCents, type PlanPeriodKey } from '@/lib/format';
import { getAvailablePeriods, subscriptionActions } from '@/lib/subscription';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

function formatPlanQuota(transferEnable: number): string {
  if (transferEnable >= 1_048_576) {
    return formatBytes(transferEnable);
  }
  return `${transferEnable} GB`;
}

const PERIOD_MONTHS: Partial<Record<PlanPeriodKey, number>> = {
  month_price: 1,
  quarter_price: 3,
  half_year_price: 6,
  year_price: 12,
  two_year_price: 24,
  three_year_price: 36,
};

/** Computes integer percentage saved vs monthly rate when monthly price is defined. */
function computeSavingsPct(
  plan: Schemas['PublicPlanDto'],
  periodKey: PlanPeriodKey,
  priceCents: number,
): number {
  const monthly = plan.month_price;
  const months = PERIOD_MONTHS[periodKey];
  if (!monthly || monthly <= 0 || !months || months <= 1 || priceCents <= 0) return 0;
  const baseline = monthly * months;
  if (priceCents >= baseline) return 0;
  const pct = Math.round(((baseline - priceCents) * 100) / baseline);
  return pct >= 5 ? pct : 0;
}

export function PlansPage() {
  const { t } = useI18n();
  const { siteConfig } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedTag, setSelectedTag] = useState<string>('ALL');
  const [checkoutPlan, setCheckoutPlan] = useState<Schemas['PublicPlanDto'] | null>(null);
  const [selectedPeriod, setSelectedPeriod] = useState<PlanPeriodKey>('month_price');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<Schemas['CouponDto'] | null>(null);

  const { action, plan: suggestedId, period: suggestedPeriod } = useSearch({ from: '/app/plans' });
  const [resetOnly, setResetOnly] = useState(false);
  const subscription = useQuery({
    queryKey: ['user', 'subscribe'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/getSubscribe')),
  });
  const sub = subscription.data;
  const { current, canRenew, canReset } = subscriptionActions(sub);

  const plansQuery = useQuery({
    queryKey: ['user', 'plans'],
    queryFn: async () => {
      const data = unwrapEnvelope(await apiClient.GET('/api/v1/user/plan/fetch'));
      return Array.isArray(data) ? data : [data];
    },
  });

  const commConfigQuery = useQuery({
    queryKey: ['user', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/user/comm/config')),
    staleTime: 120_000,
  });

  const currencySymbol = commConfigQuery.data?.currency_symbol ?? '¥';
  const plans = useMemo(() => (plansQuery.data ?? []).filter((p) => p.show), [plansQuery.data]);

  const tagOptions = useMemo(() => {
    const set = new Set<string>();
    for (const plan of plans) {
      for (const tag of plan.tags) {
        if (tag.trim()) set.add(tag.trim());
      }
    }
    const tags = Array.from(set);
    if (tags.length === 0) return [];
    return [
      { value: 'ALL', label: t('common.all') },
      ...tags.map((tag) => ({ value: tag, label: tag })),
    ];
  }, [plans, t]);

  const filteredPlans = useMemo(() => {
    if (selectedTag === 'ALL') return plans;
    return plans.filter((p) => p.tags.includes(selectedTag));
  }, [plans, selectedTag]);

  const openPlanCheckout = (plan: Schemas['PublicPlanDto'], reset = false) => {
    const periods = getAvailablePeriods(plan, reset);
    setResetOnly(reset);
    if (periods.length === 0) return;
    setCheckoutPlan(plan);
    setSelectedPeriod(periods[0]?.key ?? 'month_price');
    setCouponInput('');
    setAppliedCoupon(null);
  };

  useEffect(() => {
    if (!action || !sub) return;
    if (current && (action === 'reset' ? canReset : canRenew)) {
      openPlanCheckout(current, action === 'reset');
    }
    void navigate({ to: '/plans', search: {}, replace: true });
  }, [action, current, sub, canReset, canRenew, navigate]);

  useEffect(() => {
    if (!suggestedId || !plansQuery.isSuccess || plansQuery.isFetching || !sub) return;
    const plan = plans.find((p) => p.id === suggestedId);
    const period = plan && getAvailablePeriods(plan).find((p) => p.key === suggestedPeriod);
    if (plan && period && plan.sell && plan.capacity_limit !== 'Sold out' && plan.capacity_limit !== 0 &&
        (plan.id !== current?.id || plan.renew)) {
      openPlanCheckout(plan);
      setSelectedPeriod(period.key);
    } else {
      toast.error(t('ai.help.changed'));
    }
    void navigate({ to: '/plans', search: {}, replace: true });
  }, [suggestedId, suggestedPeriod, sub, current?.id, plans, plansQuery.isSuccess, plansQuery.isFetching, navigate, t, toast]);

  const couponMutation = useMutation({
    mutationFn: async () => {
      if (!checkoutPlan || !couponInput.trim()) {
        throw new ApiRequestError('Invalid coupon');
      }
      return unwrapEnvelope(
        await apiClient.POST('/api/v1/user/coupon/check', {
          body: {
            code: couponInput.trim(),
            plan_id: checkoutPlan.id,
            period: selectedPeriod,
          },
        }),
      );
    },
    onSuccess: (coupon) => {
      setAppliedCoupon(coupon);
      toast.success(t('plan.couponApplied', { name: coupon.name }));
    },
    onError: (err) => {
      setAppliedCoupon(null);
      toast.error(err instanceof ApiRequestError ? t(err.message) : t('Invalid coupon'));
    },
  });

  const createOrderMutation = useMutation({
    mutationFn: async () => {
      if (!checkoutPlan) {
        throw new ApiRequestError('This subscription does not exist');
      }
      return unwrapEnvelope(
        await apiClient.POST('/api/v1/user/order/save', {
          body: {
            plan_id: checkoutPlan.id,
            period: selectedPeriod,
            coupon_code: appliedCoupon?.code ?? null,
          },
        }),
      );
    },
    onSuccess: (tradeNo) => {
      void queryClient.invalidateQueries({ queryKey: ['user', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['user', 'stat'] });
      void queryClient.invalidateQueries({ queryKey: ['user', 'info'] });
      setCheckoutPlan(null);
      void navigate({ to: '/orders/$tradeNo', params: { tradeNo } });
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiRequestError ? t(err.message) : t('Request failed, please try again later'),
      );
    },
  });

  const modalPeriods = checkoutPlan ? getAvailablePeriods(checkoutPlan, resetOnly) : [];
  const preview = useQuery({
    queryKey: ['user', 'quote', checkoutPlan?.id, selectedPeriod, appliedCoupon?.code],
    enabled: !!checkoutPlan,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      unwrapEnvelope(
        await apiClient.POST('/api/v1/user/order/preview', {
          signal,
          body: {
            plan_id: checkoutPlan!.id,
            period: selectedPeriod,
            coupon_code: appliedCoupon?.code ?? null,
          },
        }),
      ),
  });
  const quote = preview.data;
  const couponPending = !!couponInput.trim() && !appliedCoupon;
  const featuredPlanId = siteConfig.landing?.plans_section?.featured_plan_id;

  return (
    <div className="space-y-7">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('plan.title')}</h1>
          <p className="mt-1 text-sm text-secondary">{t('plan.subtitle')}</p>
        </div>

        {tagOptions.length > 0 &&
          (tagOptions.length <= 5 ? (
            <div className="xb-segmented-scroll">
              <SegmentedControl
                aria-label={t('plan.title')}
                items={tagOptions}
                value={selectedTag}
                onValueChange={setSelectedTag}
              />
            </div>
          ) : (
            <Select
              aria-label={t('plan.title')}
              className="w-full sm:w-72"
              items={tagOptions}
              value={selectedTag}
              onValueChange={(next) => setSelectedTag(next ?? 'ALL')}
            />
          ))}
      </div>

      {subscription.isError && <QueryFailure query={subscription} />}
      {current && (canRenew || canReset) && (
        <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <p className="text-xs text-secondary">{t('dash.currentPlan')}</p>
            <h2 className="font-semibold text-foreground">{current.name}</h2>
            <p className="mt-0.5 text-xs text-secondary">{t('plan.upgradeSurplusHint')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canRenew && (
              <Button type="button" onClick={() => openPlanCheckout(current)}>
                {t('plan.renew')}
              </Button>
            )}
            {canReset && (
              <Button type="button" variant="outline" onClick={() => openPlanCheckout(current, true)}>
                {t('plan.reset')}
              </Button>
            )}
          </div>
        </Card>
      )}

      {plansQuery.isError && !plansQuery.data ? (
        <QueryFailure query={plansQuery} />
      ) : plansQuery.isLoading ? (
        <PlanGridSkeleton />
      ) : filteredPlans.length === 0 ? (
        <Card className="rounded-2xl p-10 text-center text-sm text-secondary">
          {t('common.empty')}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {filteredPlans.map((plan) => {
            const periods = getAvailablePeriods(plan);
            const headlinePeriod = periods[0];
            const isCurrent = current?.id === plan.id;
            const isFeatured = featuredPlanId === plan.id;
            const maxSavingsPct = periods.reduce(
              (best, p) => Math.max(best, computeSavingsPct(plan, p.key, p.priceCents)),
              0,
            );
            const isSoldOut =
              !plan.sell ||
              (isCurrent && !plan.renew) ||
              plan.capacity_limit === 'Sold out' ||
              plan.capacity_limit === 0 ||
              periods.length === 0;

            return (
              <ContextMenu
                key={plan.id}
                aria-label={plan.name}
                items={[
                  {
                    label: t('plan.selectPlan'),
                    icon: <CreditCard className="h-4 w-4" />,
                    disabled: isSoldOut,
                    onSelect: () => openPlanCheckout(plan),
                  },
                  {
                    label: t('common.copied'),
                    icon: <Copy className="h-4 w-4" />,
                    onSelect: () => {
                      void navigator.clipboard.writeText(plan.name);
                      toast.success(t('common.copied'));
                    },
                  },
                ]}
              >
                <Card
                  className={cn(
                    'flex h-full flex-col justify-between rounded-2xl p-6 sm:p-7',
                    isFeatured && 'ring-1 ring-brand/45',
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-xl font-bold text-foreground">{plan.name}</h2>
                        {plan.tags.length > 0 && (
                          <p className="mt-1 text-xs font-medium text-brand">
                            {plan.tags.join(' · ')}
                          </p>
                        )}
                      </div>
                      {isCurrent ? (
                        <span className="text-xs font-semibold text-brand">
                          {t('dash.currentPlan')}
                        </span>
                      ) : isFeatured ? (
                        <span className="text-xs font-semibold text-brand">
                          {siteConfig.landing?.plans_section?.featured_badge || t('plan.recommended')}
                        </span>
                      ) : null}
                    </div>

                    {headlinePeriod && (
                      <div className="mt-5 space-y-1 tabular-nums">
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-[var(--font-display)] text-3xl sm:text-4xl font-bold tracking-tight text-foreground">
                            {formatCents(headlinePeriod.priceCents, currencySymbol)}
                          </span>
                          <span className="text-sm text-secondary">
                            / {t(`plan.period.${headlinePeriod.key}`)}
                          </span>
                        </div>
                        {maxSavingsPct > 0 && (
                          <p className="text-xs font-semibold text-success">
                            {t('plan.saveUpTo', { pct: maxSavingsPct })}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="mt-5 grid grid-cols-2 gap-4 border-y border-border/80 py-3.5 text-xs">
                      <div>
                        <span className="text-secondary">{t('plan.trafficQuota')}</span>
                        <p className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                          <span dir="ltr" className="inline-block">
                            {formatPlanQuota(plan.transfer_enable)}
                          </span>
                        </p>
                      </div>
                      <div>
                        <span className="text-secondary">{t('dash.speedLimit')}</span>
                        <p className="mt-0.5 text-sm font-semibold text-foreground tabular-nums">
                          {plan.speed_limit ? (
                            <span dir="ltr" className="inline-block">
                              {`${plan.speed_limit} Mbps`}
                            </span>
                          ) : (
                            t('dash.unlimitedSpeed')
                          )}
                        </p>
                      </div>
                    </div>

                    {plan.content && (
                      <div className="xb-markdown mt-5 text-sm">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{plan.content}</ReactMarkdown>
                      </div>
                    )}
                  </div>

                  <div className="mt-7 pt-1">
                    <Button
                      type="button"
                      className="w-full"
                      variant={isSoldOut ? 'secondary' : 'default'}
                      disabled={isSoldOut}
                      onClick={() => openPlanCheckout(plan)}
                    >
                      {isCurrent && !plan.renew
                        ? t('plan.noRenew')
                        : isSoldOut
                          ? t('plan.soldOut')
                          : isCurrent
                            ? t('plan.renew')
                            : t('plan.selectPlan')}
                    </Button>
                  </div>
                </Card>
              </ContextMenu>
            );
          })}
        </div>
      )}

      {/* Billing Cycle & Coupon Trial Modal */}
      <Modal
        open={checkoutPlan !== null}
        onOpenChange={(open) => {
          if (!open && !couponMutation.isPending && !createOrderMutation.isPending) {
            setCheckoutPlan(null);
          }
        }}
        width="lg"
        title={t('plan.checkoutTitle')}
        footer={
          <Button
            type="button"
            className="w-full"
            disabled={
              !quote ||
              preview.isFetching ||
              preview.isError ||
              couponPending ||
              couponMutation.isPending
            }
            loading={createOrderMutation.isPending}
            onClick={() => createOrderMutation.mutate()}
          >
            {t('plan.createOrderBtn')}
          </Button>
        }
      >
        {checkoutPlan && (
          <div className="space-y-5">
            <p className="text-sm font-medium text-foreground">{checkoutPlan.name}</p>

            <div className="space-y-2.5">
              <Label>{t('plan.choosePeriod')}</Label>
              <RadioGroup
                aria-label={t('plan.choosePeriod')}
                name="billing_period"
                className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                items={modalPeriods.map((period) => {
                  const savePct = computeSavingsPct(checkoutPlan, period.key, period.priceCents);
                  return {
                    value: period.key,
                    label: (
                      <span className="flex flex-1 items-center justify-between gap-2 tabular-nums">
                        <span className="flex items-center gap-1.5">
                          <span>{t(`plan.period.${period.key}`)}</span>
                          {savePct > 0 && (
                            <span className="text-xs font-semibold text-success">
                              -{savePct}%
                            </span>
                          )}
                        </span>
                        <span className="font-semibold">
                          {formatCents(period.priceCents, currencySymbol)}
                        </span>
                      </span>
                    ),
                  };
                })}
                value={selectedPeriod}
                onValueChange={(next) => {
                  const period = modalPeriods.find((item) => item.key === next);
                  if (!period) return;
                  if (couponMutation.isPending || createOrderMutation.isPending) return;
                  setSelectedPeriod(period.key);
                  if (
                    appliedCoupon?.limit_period &&
                    appliedCoupon.limit_period.length > 0 &&
                    !appliedCoupon.limit_period.includes(period.key)
                  ) {
                    setAppliedCoupon(null);
                  }
                }}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="coupon-input">{t('plan.couponLabel')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="coupon-input"
                  size="lg"
                  className="flex-1"
                  disabled={couponMutation.isPending || createOrderMutation.isPending}
                  value={couponInput}
                  onValueChange={(value) => {
                    setCouponInput(value);
                    if (appliedCoupon && value.trim() !== appliedCoupon.code) {
                      setAppliedCoupon(null);
                    }
                  }}
                  placeholder={t('plan.couponPlaceholder')}
                />
                <Button
                  type="button"
                  variant="outline"
                  icon={<Tag />}
                  loading={couponMutation.isPending}
                  disabled={!couponInput.trim() || createOrderMutation.isPending}
                  onClick={() => couponMutation.mutate()}
                >
                  {t('plan.verifyCoupon')}
                </Button>
              </div>
              {appliedCoupon && (
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
                  <Check className="h-3.5 w-3.5" />
                  <span>{t('plan.couponApplied', { name: appliedCoupon.name })}</span>
                </p>
              )}
            </div>

            {couponPending && <p className="text-xs text-warning">{t('plan.verifyFirst')}</p>}
            {preview.isError ? (
              <div className="space-y-3">
                <p className="text-sm text-danger">{t(preview.error.message)}</p>
                <QueryFailure query={preview} />
                <Link to="/orders" className="text-sm text-brand">
                  {t('nav.orders')}
                </Link>
              </div>
            ) : !quote || preview.isFetching ? (
              <p role="status" className="text-sm text-secondary">
                {t('common.loading')}
              </p>
            ) : (
              <Glass variant="regular" className="space-y-2 rounded-xl p-4 text-sm tabular-nums">
                <div className="flex items-center justify-between">
                  <span>{t('plan.subtotal')}</span>
                  <span>{formatCents(quote.base_amount, currencySymbol)}</span>
                </div>
                {(
                  [
                    ['plan.couponLabel', quote.coupon_discount],
                    ['plan.memberDiscount', quote.member_discount],
                    ['plan.tierDiscount', quote.tier_discount],
                    ['order.surplusDeducted', quote.surplus_amount],
                    ['order.balanceDeducted', quote.balance_amount],
                  ] as const
                ).map(([label, amount]) =>
                  amount && amount > 0 ? (
                    <div key={label} className="flex items-center justify-between text-success">
                      <span>
                        {t(label)}
                        {label === 'plan.tierDiscount' && quote.tier_name ? ` · ${quote.tier_name}` : ''}
                      </span>
                      <span>{formatCents(-amount, currencySymbol)}</span>
                    </div>
                  ) : null,
                )}
                {quote.renewal_bonus_gb > 0 && (
                  <p className="xb-renewal-bonus text-xs font-semibold">
                    🎁 {t('plan.renewalBonus', { gb: quote.renewal_bonus_gb })}
                  </p>
                )}
                {!!quote.surplus_credit && (
                  <p className="text-xs text-brand">
                    {t('plan.credit')} +{formatCents(quote.surplus_credit, currencySymbol)}
                  </p>
                )}
                <div className="flex items-center justify-between border-t border-border/80 pt-2.5 text-base font-bold">
                  <span>{t('plan.estimatedTotal')}</span>
                  <span>{formatCents(quote.total_amount, currencySymbol)}</span>
                </div>
                <p className="text-xs text-secondary">{t('plan.beforeFees')}</p>
              </Glass>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
