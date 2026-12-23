import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button, Glass, TabBar } from 'glisse';
import { ArrowDown, ArrowUpRight, Gauge, Laptop, Radio, Sparkles, Waypoints } from 'lucide-react';
import {
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { apiClient, unwrapEnvelope } from '@/api/client';
import type { components } from '@/api/schema';
import portrait from '@/assets/landing-portrait.webp';
import portraitMobile from '@/assets/landing-portrait-mobile.webp';
import { ClientMarquee } from '@/components/landing/ClientMarquee';
import { FeatureBento } from '@/components/landing/FeatureBento';
import { LandingFaq } from '@/components/landing/LandingFaq';
import { SignalField, type SignalLayout } from '@/components/landing/SignalField';
import { TypewriterText } from '@/components/landing/TypewriterText';
import { formatBytes, formatCents, PLAN_PERIOD_KEYS } from '@/lib/format';
import { isSafeUrl, parseSiteThemeConfig, resolveLandingForLocale } from '@/lib/site-config';
import { useAuth } from '@/providers/auth';
import { useI18n } from '@/providers/i18n';
import './LandingPage.css';

type PublicPlan = components['schemas']['PublicPlanDto'];

const CAPABILITIES = [
  { Icon: Laptop, title: 'landing.connect', detail: 'landing.connectDetail' },
  { Icon: Gauge, title: 'landing.usage', detail: 'landing.usageDetail' },
  { Icon: Radio, title: 'landing.support', detail: 'landing.supportDetail' },
] as const;

const SECTIONS = [
  { id: 'home', label: 'landing.home' },
  { id: 'plans', label: 'landing.plans' },
  { id: 'connection', label: 'landing.features' },
] as const;

const SIGNAL_GLYPHS = '+ = 2 t * : + = t 2 * + : = 2 t + * = : 2 + t = * 2 : + = t *';

const CTA_LAYOUT: SignalLayout = {
  desktop: [
    { x: 0.12, y: 0.5, rx: 0.11, ry: 0.42, weight: 1, phase: 0 },
    { x: 0.88, y: 0.5, rx: 0.11, ry: 0.42, weight: 1, phase: 2.2 },
    { x: 0.5, y: 1.05, rx: 0.28, ry: 0.16, weight: 0.6, phase: 4.1 },
  ],
  mobile: [
    { x: 0.5, y: 0.04, rx: 0.55, ry: 0.1, weight: 0.9, phase: 0 },
    { x: 0.5, y: 0.98, rx: 0.55, ry: 0.1, weight: 0.9, phase: 2.6 },
  ],
};

type LandingSection = (typeof SECTIONS)[number]['id'];

function SectionLink({ 'aria-current': current, ...props }: ComponentProps<'a'>) {
  return <a {...props} aria-current={current ? 'location' : undefined} />;
}

function trackGlow(e: PointerEvent<HTMLElement>) {
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  el.style.setProperty('--my', `${e.clientY - rect.top}px`);
}

function formatQuota(transferEnable: number): string {
  return transferEnable >= 1_048_576 ? formatBytes(transferEnable) : `${transferEnable} GB`;
}

function PlanCard({
  plan,
  t,
  symbol,
  featuredBadge,
}: {
  plan: PublicPlan;
  symbol?: string;
  t: (key: string) => string;
  featuredBadge?: string;
}) {
  const periods = PLAN_PERIOD_KEYS.filter(
    (key) => key !== 'reset_price' && typeof plan[key] === 'number',
  );
  const headline = periods[0];
  const headlinePrice = headline ? plan[headline] : null;
  return (
    <li
      className="landing-plan-card"
      data-reveal=""
      onPointerMove={trackGlow}
      style={
        featuredBadge
          ? { borderColor: 'rgba(160, 229, 255, 0.55)', boxShadow: '0 0 36px -12px rgba(160, 229, 255, 0.35)' }
          : undefined
      }
    >
      <div className="flex items-start justify-between gap-2">
        <h3>{plan.name}</h3>
        {featuredBadge && (
          <Glass
            variant="clear"
            tint="var(--landing-action-tint)"
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
          >
            <Sparkles size={11} aria-hidden="true" />
            <span>{featuredBadge}</span>
          </Glass>
        )}
      </div>
      <p className="landing-plan-quota">
        <strong>{formatQuota(plan.transfer_enable)}</strong>
        <span>{t('plan.trafficQuota')}</span>
      </p>
      <div className="landing-plan-foot">
        {!plan.sell ? (
          <p className="landing-plan-price">{t('plan.soldOut')}</p>
        ) : headline && typeof headlinePrice === 'number' ? (
          <p className="landing-plan-price">
            <strong>{formatCents(headlinePrice, symbol)}</strong>
            <span> / {t(`plan.period.${headline}`)}</span>
          </p>
        ) : null}
        {periods.length > 1 && (
          <p className="landing-plan-periods">
            {periods.map((key) => t(`plan.period.${key}`)).join(' · ')}
          </p>
        )}
      </div>
    </li>
  );
}

function SignalStatus({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div className="landing-signal-status" data-reveal="" onPointerMove={trackGlow}>
      <p className="landing-signal-glyphs" aria-hidden="true">
        <span>{SIGNAL_GLYPHS}</span>
      </p>
      <p role="status">{message}</p>
      {children}
    </div>
  );
}

export function LandingPage() {
  const { t, locale } = useI18n();
  const { isAuthenticated } = useAuth();
  const heroRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [activeSection, setActiveSection] = useState<LandingSection>('home');
  const parallaxFrame = useRef(0);

  const config = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async ({ signal }) =>
      unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config', { signal })),
    staleTime: 300_000,
  });

  const siteTheme = useMemo(
    () => parseSiteThemeConfig(config.data?.theme_config),
    [config.data?.theme_config],
  );
  const landingCfg = useMemo(
    () => resolveLandingForLocale(siteTheme.landing, locale),
    [siteTheme.landing, locale],
  );

  const brand = config.data?.app_name?.trim() || 'Xboard';
  const accountRoute = isAuthenticated ? '/dashboard' : '/login';
  const startRoute = isAuthenticated ? '/plans' : '/register';
  const accountLabel = t(isAuthenticated ? 'nav.dashboard' : 'auth.signInBtn');
  const startLabel =
    (!isAuthenticated && landingCfg.hero?.cta_label?.trim()) ||
    t(isAuthenticated ? 'nav.plans' : 'auth.goRegister');

  const heroTitle = landingCfg.hero?.title?.trim() || t('landing.title');
  const heroSubtitle = landingCfg.hero?.subtitle?.trim();
  const heroDesktopImg = isSafeUrl(landingCfg.hero?.hero_image_url)
    ? landingCfg.hero!.hero_image_url!
    : portrait;
  const heroMobileImg = isSafeUrl(landingCfg.hero?.hero_mobile_image_url)
    ? landingCfg.hero!.hero_mobile_image_url!
    : isSafeUrl(landingCfg.hero?.hero_image_url)
      ? landingCfg.hero!.hero_image_url!
      : portraitMobile;

  const promo = landingCfg.promo_banner;
  const showPromo = Boolean(promo?.enabled && promo?.text?.trim());

  const plans = useQuery({
    queryKey: ['guest', 'plan', 'list'],
    queryFn: async ({ signal }) =>
      unwrapEnvelope(await apiClient.GET('/api/v1/guest/plan/fetch', { signal })),
    staleTime: 30_000,
  });

  useLayoutEffect(() => {
    const header = headerRef.current;
    const landing = header?.parentElement;
    const plansSection = document.getElementById('plans');
    const connectionSection = document.getElementById('connection');
    if (!header || !landing || !plansSection || !connectionSection) return;

    let frame = 0;
    let headerHeight = 0;
    const updateSection = () => {
      frame = 0;
      const sectionLine = headerHeight + 28;
      const atBottom =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      if (connectionSection.getBoundingClientRect().top <= sectionLine || atBottom) {
        setActiveSection('connection');
      } else {
        setActiveSection(
          plansSection.getBoundingClientRect().top <= sectionLine ? 'plans' : 'home',
        );
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(updateSection);
    };
    const measureHeader = () => {
      headerHeight = header.offsetHeight;
      landing.style.setProperty('--landing-header-height', `${headerHeight}px`);
      onScroll();
    };

    measureHeader();
    const initialTarget = SECTIONS.find(({ id }) => window.location.hash === `#${id}`);
    if (initialTarget && initialTarget.id !== 'home') {
      document.getElementById(initialTarget.id)?.scrollIntoView();
    }
    const resize = new ResizeObserver(measureHeader);
    resize.observe(header);
    resize.observe(plansSection);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  const onHeroPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const hero = heroRef.current;
    if (!hero) return;
    const rect = hero.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    cancelAnimationFrame(parallaxFrame.current);
    parallaxFrame.current = requestAnimationFrame(() => {
      hero.style.setProperty('--px', px.toFixed(3));
      hero.style.setProperty('--py', py.toFixed(3));
    });
  };

  const footerLinks = (landingCfg.cta_footer?.links ?? []).filter(
    (item) => item.label.trim() && isSafeUrl(item.href),
  );
  const footerCopyright =
    landingCfg.cta_footer?.copyright?.trim() ||
    siteTheme.footer_text ||
    `© ${new Date().getFullYear()} ${brand}`;

  return (
    <div className="landing" id="home" data-theme="dark">
      <title>{`${brand} | ${landingCfg.plans_section?.title?.trim() || t('landing.plans')}`}</title>
      {config.data?.app_description && (
        <meta name="description" content={config.data.app_description} />
      )}
      <header className="landing-top" ref={headerRef} data-section={activeSection}>
        <div className="landing-container landing-top-inner">
          <a className="landing-brand" href="#home" aria-label={`${brand} · ${t('landing.home')}`}>
            <Glass
              interactive
              variant="regular"
              tint="var(--landing-paper)"
              data-theme="light"
              className="landing-brand-mark"
            >
              {config.data?.logo ? (
                <img src={config.data.logo} alt="" width="36" height="36" />
              ) : (
                <Waypoints size={21} strokeWidth={2} aria-hidden="true" />
              )}
            </Glass>
            {brand}
          </a>
          <TabBar
            aria-label={t('landing.navigation')}
            className="landing-nav"
            items={SECTIONS.map(({ id, label }) => ({ value: id, label: t(label), href: `#${id}` }))}
            value={activeSection}
            link={SectionLink}
          />
          <div className="landing-account">
            <Link className="landing-glass-link" to={accountRoute}>
              <Glass interactive variant="regular" className="landing-glass-action">
                {accountLabel}
              </Glass>
            </Link>
            <Link className="landing-glass-link landing-top-cta" to={startRoute}>
              <Glass
                interactive
                variant="clear"
                tint="var(--landing-action-tint)"
                className="landing-glass-action landing-glass-action-primary"
              >
                {startLabel}
              </Glass>
            </Link>
          </div>
        </div>
      </header>

      <div className="landing-hero" ref={heroRef} onPointerMove={onHeroPointer}>
        <picture className="landing-art" aria-hidden="true">
          <source media="(max-width: 719px)" srcSet={heroMobileImg} />
          <img
            data-glisse-backdrop=""
            src={heroDesktopImg}
            alt=""
            width="1672"
            height="941"
            fetchPriority="high"
          />
        </picture>
        <SignalField className="landing-signals" />
        <div className="landing-grain" aria-hidden="true" />

        <div className="landing-container landing-hero-inner">
          <div className="landing-intro">
            {showPromo && (
              <div className="mb-4">
                {promo?.cta_href && isSafeUrl(promo.cta_href) ? (
                  <a href={promo.cta_href} className="landing-glass-link">
                    <Glass
                      interactive
                      variant="regular"
                      className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium"
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{promo.text}</span>
                      {promo.cta_label && (
                        <strong className="underline underline-offset-2">{promo.cta_label}</strong>
                      )}
                    </Glass>
                  </a>
                ) : (
                  <Glass
                    variant="regular"
                    className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium"
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    <span>{promo?.text}</span>
                  </Glass>
                )}
              </div>
            )}
            <h1>
              <TypewriterText key={heroTitle} text={heroTitle} mutedLines={[0]} />
            </h1>
            {heroSubtitle && (
              <p className="mt-4 max-w-xl text-base text-white/75 leading-relaxed">{heroSubtitle}</p>
            )}
            <Link className="landing-glass-link landing-hero-cta" to={startRoute}>
              <Glass
                interactive
                variant="clear"
                tint="var(--landing-action-tint)"
                className="landing-glass-action landing-glass-action-primary"
              >
                {startLabel}
                <ArrowUpRight size={17} aria-hidden="true" />
              </Glass>
            </Link>
          </div>
        </div>

        <div className="landing-bottom">
          <div className="landing-container landing-bottom-inner">
            <a href="#plans" className="landing-glass-link">
              <Glass interactive variant="regular" className="landing-glass-action">
                <ArrowDown size={15} aria-hidden="true" />
                {t('landing.browse')}
              </Glass>
            </a>
          </div>
        </div>
      </div>

      <main className="landing-main">
        <ClientMarquee title={t('landing.clientsTitle')} />

        <section
          className="landing-section landing-container"
          id="plans"
          aria-labelledby="landing-plans-title"
        >
          <div className="landing-section-head" data-reveal="">
            <h2 id="landing-plans-title">
              {landingCfg.plans_section?.title?.trim() || t('landing.plans')}
            </h2>
            <p>{landingCfg.plans_section?.subtitle?.trim() || t('landing.plansDetail')}</p>
          </div>
          {plans.isPending ? (
            <ul className="landing-plan-grid" aria-busy="true">
              <li className="sr-only" role="status">
                {t('common.loading')}
              </li>
              {[0, 1, 2].map((i) => (
                <li key={i} className="landing-plan-card landing-plan-skeleton" aria-hidden="true" />
              ))}
            </ul>
          ) : plans.isError && !plans.data ? (
            <SignalStatus message={t('landing.plansError')}>
              <Button
                type="button"
                variant="glass"
                size="lg"
                loading={plans.isFetching}
                onClick={() => void plans.refetch()}
              >
                {t('common.refresh')}
              </Button>
            </SignalStatus>
          ) : plans.data?.length ? (
            <>
              <ul className="landing-plan-grid">
                {plans.data.map((plan) => {
                  const isFeatured =
                    landingCfg.plans_section?.featured_plan_id != null &&
                    plan.id === landingCfg.plans_section.featured_plan_id;
                  return (
                    <PlanCard
                      symbol={config.data?.currency_symbol}
                      key={plan.id}
                      plan={plan}
                      t={t}
                      featuredBadge={
                        isFeatured
                          ? landingCfg.plans_section?.featured_badge?.trim() || t('plan.recommended')
                          : undefined
                      }
                    />
                  );
                })}
              </ul>
              <Link
                className="landing-glass-link landing-plans-cta"
                to={isAuthenticated ? '/plans' : '/login'}
              >
                <Glass
                  interactive
                  variant="clear"
                  tint="var(--landing-action-tint)"
                  className="landing-glass-action landing-glass-action-primary"
                >
                  {t(isAuthenticated ? 'nav.plans' : 'landing.signInToChoose')}
                  <ArrowUpRight size={17} aria-hidden="true" />
                </Glass>
              </Link>
            </>
          ) : (
            <SignalStatus message={t('landing.noPlans')} />
          )}
        </section>

        <FeatureBento t={t} config={landingCfg.bento} />

        <section
          className="landing-flow"
          id="connection"
          aria-labelledby="landing-features-title"
        >
          <div className="landing-container landing-section">
            <div className="landing-section-head landing-section-head-center" data-reveal="">
              <h2 id="landing-features-title">{t('landing.featuresTitle')}</h2>
            </div>
            <ol className="landing-steps">
              {CAPABILITIES.map(({ Icon, title, detail }) => (
                <li key={title} className="landing-step" data-reveal="">
                  <Glass variant="regular" className="landing-step-node">
                    <Icon size={22} strokeWidth={1.5} aria-hidden="true" />
                  </Glass>
                  <h3>{t(title)}</h3>
                  <p>{t(detail)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <LandingFaq t={t} items={landingCfg.faqs} />

        <section
          className="landing-cta"
          aria-labelledby="landing-cta-title"
          onPointerMove={trackGlow}
        >
          <SignalField className="landing-cta-signals" layout={CTA_LAYOUT} />
          <div className="landing-container landing-cta-inner" data-reveal="">
            <h2 id="landing-cta-title">
              {landingCfg.cta_footer?.title?.trim() || t('landing.ctaTitle')}
            </h2>
            <p>{t('landing.ctaDetail')}</p>
            <Link className="landing-glass-link landing-cta-action" to={startRoute}>
              <Glass
                interactive
                variant="clear"
                tint="var(--landing-action-tint)"
                className="landing-glass-action landing-glass-action-primary"
              >
                {landingCfg.cta_footer?.cta_label?.trim() || startLabel}
                <ArrowUpRight size={17} aria-hidden="true" />
              </Glass>
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <a className="landing-brand" href="#home">
            {brand}
          </a>
          <nav className="landing-footer-links" aria-label={t('landing.navigation')}>
            <a href="#plans">{t('landing.plans')}</a>
            <a href="#connection">{t('landing.features')}</a>
            {config.data?.tos_url && <a href={config.data.tos_url}>{t('landing.terms')}</a>}
            {siteTheme.support_url && (
              <a href={siteTheme.support_url} target="_blank" rel="noopener noreferrer">
                {t('ticket.support')}
              </a>
            )}
            {footerLinks.map((item) => (
              <a
                key={`${item.label}-${item.href}`}
                href={item.href}
                target={item.href.startsWith('http') ? '_blank' : undefined}
                rel={item.href.startsWith('http') ? 'noopener noreferrer' : undefined}
              >
                {item.label}
              </a>
            ))}
            <Link to={accountRoute}>{accountLabel}</Link>
          </nav>
        </div>
        <p className="landing-footer-mark" aria-hidden="true">
          {brand}
        </p>
        <p className="landing-container landing-footer-copy">{footerCopyright}</p>
      </footer>
    </div>
  );
}
