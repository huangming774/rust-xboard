import { Link } from '@tanstack/react-router';
import { ArrowUpRight, BookOpen, CircleHelp, ListFilter, MessageCircle, MonitorSmartphone } from 'lucide-react';
import type { Schemas } from '@/api/client';
import { formatCents, parseYuanToCents, type PlanPeriodKey } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n';
import { ConnectionTest } from './ServiceDesk';

export interface SupportForm {
  mode: Schemas['SupportMode'];
  device: string;
  period: string;
  traffic: string;
  budget: string;
  devices: string;
}
export const defaultSupport: SupportForm = {
  mode: 'auto', device: '', period: '', traffic: '', budget: '', devices: '',
};

const modes = [
  ['auto', CircleHelp], ['knowledge', BookOpen], ['plan', ListFilter],
  ['guide', MonitorSmartphone], ['chat', MessageCircle],
] as const;

const periods: Record<string, PlanPeriodKey> = {
  monthly: 'month_price', quarterly: 'quarter_price', half_yearly: 'half_year_price',
  yearly: 'year_price', two_yearly: 'two_year_price', three_yearly: 'three_year_price', onetime: 'onetime_price',
};

type Translate = ReturnType<typeof useI18n>['t'];

export function userQuestion(form: SupportForm, draft: string, t: Translate, symbol: string) {
  const text = draft.trim();
  if (form.mode === 'guide' && form.device) return form.device + ' · ' + (text || t('ai.help.steps'));
  if (form.mode !== 'plan') return text;
  const needs = [
    form.period && t('plan.period.' + periods[form.period]),
    form.budget && t('ai.help.max', { value: symbol + form.budget }),
    form.traffic && t('ai.help.min', { value: form.traffic }),
    form.devices && t('ai.help.count', { value: form.devices }),
  ].filter(Boolean);
  return needs.length ? [text || t('ai.help.choose'), needs.join(' · ')].join('\n') : text;
}

export function supportRequest(form: SupportForm, language: string): Schemas['SupportRequest'] {
  const plan = form.mode === 'plan';
  return {
    mode: form.mode, language,
    device: form.mode === 'guide' && form.device ? form.device : null,
    period: plan && form.period ? form.period : null,
    budget_cents: plan && form.budget ? parseYuanToCents(form.budget) : null,
    traffic_gb: plan && form.traffic ? Number(form.traffic) : null,
    devices: plan && form.devices ? Number(form.devices) : null,
  };
}

const field = 'mt-1 block h-9 min-w-0 w-full rounded-xl border border-[var(--ai-border)] bg-[var(--ai-surface)] px-2 text-[14px] text-[var(--ai-fg)] focus-visible:outline-[var(--ai-accent)]';

export function SupportTools({ value, change, disabled, symbol, insert }: {
  insert: (text: string) => void;
  value: SupportForm; change: (next: SupportForm) => void; disabled: boolean; symbol: string;
}) {
  const { t } = useI18n();
  return (
    <fieldset disabled={disabled} className="mb-3 min-w-0 text-xs text-[var(--ai-secondary)]">
      <legend className="sr-only">{t('ai.help.mode')}</legend>
      <div className="flex flex-wrap gap-1">
        {modes.map(([mode, Icon]) => (
          <button key={mode} type="button" aria-pressed={value.mode === mode}
            className={cn('flex min-h-8 items-center gap-1.5 rounded-full px-2.5 font-medium transition-colors hover:bg-[var(--ai-user-bubble)] sm:text-[13px]',
              value.mode === mode && 'bg-[var(--ai-user-bubble)] text-[var(--ai-accent)]')}
            onClick={() => change({ ...value, mode })}>
            <Icon className="hidden size-3.5 sm:block" aria-hidden="true" />{t('ai.help.' + mode)}
          </button>
        ))}
        <ConnectionTest insert={insert} />
      </div>
      {value.mode === 'guide' && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {['iOS', 'Android', 'Windows', 'macOS', 'Linux', 'Router'].map((device) => (
            <button key={device} type="button" aria-pressed={value.device === device}
              className="min-h-8 rounded-lg border border-[var(--ai-border)] px-2.5 aria-pressed:border-[var(--ai-accent)] aria-pressed:text-[var(--ai-accent)]"
              onClick={() => change({ ...value, device: device === value.device ? '' : device })}>
              {device === 'Router' ? t('ai.help.router') : device}
            </button>
          ))}
        </div>
      )}
      {value.mode === 'plan' && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <label className="min-w-0">{t('ai.help.period')}
            <select value={value.period} className={field} onChange={(e) => change({ ...value, period: e.target.value })}>
              <option value="">{t('ai.help.any')}</option>
              {Object.entries(periods).map(([k,v]) => <option key={k} value={k}>{t('plan.period.' + v)}</option>)}
            </select>
          </label>
          <label className="min-w-0">{t('ai.help.budget')} ({symbol})
            <input type="text" inputMode="decimal" pattern="[0-9]{1,8}([.][0-9]{1,2})?" className={field} placeholder={t('ai.help.any')}
              value={value.budget} onChange={(e) => change({ ...value, budget: e.target.value })} />
          </label>
          <label className="min-w-0">{t('ai.help.traffic')} (GB)
            <input type="number" min="1" max="10000000" step="1" inputMode="numeric" className={field} placeholder={t('ai.help.any')}
              value={value.traffic} onChange={(e) => change({ ...value, traffic: e.target.value })} />
          </label>
          <label className="min-w-0">{t('ai.help.devices')}
            <input type="number" min="1" max="10000" step="1" inputMode="numeric" className={field} placeholder={t('ai.help.any')}
              value={value.devices} onChange={(e) => change({ ...value, devices: e.target.value })} />
          </label>
        </div>
      )}
    </fieldset>
  );
}

export function SupportLinks({ links }: { links: Schemas['SupportLinks'] }) {
  const { t } = useI18n();
  return (
    <div className="mt-4 space-y-2 border-t border-[var(--ai-border)] pt-3 text-[13px] text-[var(--ai-secondary)]">
      {!!links.articles.length && <p>{t('ai.help.sources')}</p>}
      {links.articles.map((a,i) => (
        <Link key={a.id} className="flex items-center gap-2 text-[var(--ai-accent)] hover:underline" to="/knowledge" search={{ article: a.id }}>
          <span>[{i+1}]</span><span className="break-words">{a.title}</span><ArrowUpRight className="size-3.5 shrink-0" />
        </Link>
      ))}
      {!!links.plans.length && <p>{t('ai.help.matches')}</p>}
      {links.plans.map((p) => (
        <Link key={p.id} to="/plans" search={{ plan: p.id, period: periods[p.period] }}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ai-border)] p-3 hover:border-[var(--ai-accent)]">
          <span><strong className="block text-[var(--ai-fg)]">{p.name}</strong>
            {p.traffic_gb} GB {p.device_limit != null && ' · ' + t('ai.help.count', { value: p.device_limit })}
          </span>
          <span className="flex items-center gap-1 font-semibold text-[var(--ai-accent)]">
            {formatCents(p.price_cents, p.symbol)} / {t('plan.period.' + periods[p.period])}<ArrowUpRight className="size-4" />
          </span>
        </Link>
      ))}
      {!links.plans.length && !links.articles.length && (
        <p>{t(links.mode === 'plan' ? 'ai.help.unmatched' : 'ai.help.noSource')} <Link className="text-[var(--ai-accent)] hover:underline" to="/tickets">{t('ai.help.human')}</Link></p>
      )}
    </div>
  );
}
