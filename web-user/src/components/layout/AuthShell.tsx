import { Link } from '@tanstack/react-router';
import { Glass } from 'glisse';
import { AlertCircle, ArrowLeft, Check } from 'lucide-react';
import { type PointerEvent, type ReactNode, useRef } from 'react';
import portrait from '@/assets/landing-portrait.webp';
import portraitMobile from '@/assets/landing-portrait-mobile.webp';
import { CLIENT_APPS } from '@/components/landing/clients';
import { SignalField, type SignalLayout } from '@/components/landing/SignalField';
import { TypewriterText } from '@/components/landing/TypewriterText';
import { isSafeUrl, resolveLandingForLocale } from '@/lib/site-config';
import { useI18n } from '@/providers/i18n';
import { useTheme } from '@/providers/theme';
import { TopControls } from './TopControls';
import './AuthShell.css';

interface AuthShellProps {
  appName?: string;
  appDescription?: string | null;
  logo?: string | null;
  children: ReactNode;
}

type PasswordLevel = 0 | 1 | 2 | 3 | 4;

const STRENGTH_LABELS: Record<Exclude<PasswordLevel, 0>, string> = {
  1: 'auth.strengthWeak',
  2: 'auth.strengthFair',
  3: 'auth.strengthGood',
  4: 'auth.strengthStrong',
};

export function evaluatePasswordStrength(password: string): PasswordLevel {
  if (!password) return 0;
  if (password.length < 8) return 1;
  let score = 1;
  if (password.length >= 12) score += 1;
  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;
  if (classes >= 2) score += 1;
  if (classes >= 3 && password.length >= 10) score += 1;
  return Math.min(4, score) as PasswordLevel;
}

export function PasswordStrengthMeter({ password }: { password: string }) {
  const { t } = useI18n();
  const level = evaluatePasswordStrength(password);
  if (level === 0) return null;

  return (
    <div className="auth-strength-wrap">
      <div className="auth-strength" data-level={level} aria-live="polite">
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <span>{t(STRENGTH_LABELS[level])}</span>
      </div>
      {password.length < 8 && (
        <p className="auth-hint" data-tone="bad">
          <AlertCircle size={13} aria-hidden="true" />
          {t('auth.passwordTooShort')}
        </p>
      )}
    </div>
  );
}

export function PasswordMatchHint({
  password,
  confirmPassword,
}: {
  password: string;
  confirmPassword: string;
}) {
  const { t } = useI18n();
  if (!confirmPassword) return null;
  const matched = password === confirmPassword;
  return (
    <p className="auth-hint" data-tone={matched ? 'ok' : 'bad'} role="status">
      {matched ? <Check size={13} aria-hidden="true" /> : <AlertCircle size={13} aria-hidden="true" />}
      {matched ? t('auth.passwordMatched') : t('auth.passwordMismatch')}
    </p>
  );
}

// The portrait is cropped to the left half on desktop, so the glyph light is re-aimed at the face.
const AUTH_LAYOUT: SignalLayout = {
  desktop: [
    { x: 0.56, y: 0.32, rx: 0.2, ry: 0.15, weight: 1, phase: 0 },
    { x: 0.63, y: 0.26, rx: 0.1, ry: 0.07, weight: 0.5, phase: 1.7 },
    { x: 0.76, y: 0.76, rx: 0.14, ry: 0.15, weight: 0.5, phase: 3.1 },
  ],
  mobile: [
    { x: 0.55, y: 0.4, rx: 0.32, ry: 0.22, weight: 1, phase: 0 },
  ],
};

const SHOWCASE_CLIENTS = [
  CLIENT_APPS.clashVergeRev,
  CLIENT_APPS.singBox,
  CLIENT_APPS.shadowrocket,
  CLIENT_APPS.stash,
  CLIENT_APPS.clashMetaAndroid,
];

function BrandMark({ logo }: { logo?: string | null }) {
  return (
    <span className="auth-brand-mark" aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : (
        <svg viewBox="0 0 24 24" fill="none">
          <path d="M4 12C4 7.58 7.58 4 12 4s8 3.58 8 8-3.58 8-8 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M7.5 16.5 16.5 7.5M16.5 7.5H11M16.5 7.5V13" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

/** Shared stage for register / forgot-password, matching the landing page's night palette. */
export function AuthShell({ appName = 'Xboard', appDescription, logo, children }: AuthShellProps) {
  const { t, locale } = useI18n();
  const { siteConfig } = useTheme();
  const landingCfg = resolveLandingForLocale(siteConfig.landing, locale);
  const heroTitle = landingCfg.hero?.title?.trim() || t('landing.title');
  const heroImg = isSafeUrl(landingCfg.hero?.hero_image_url) ? landingCfg.hero!.hero_image_url! : portrait;
  const heroMobileImg = isSafeUrl(landingCfg.hero?.hero_mobile_image_url)
    ? landingCfg.hero!.hero_mobile_image_url!
    : isSafeUrl(landingCfg.hero?.hero_image_url)
      ? landingCfg.hero!.hero_image_url!
      : portraitMobile;
  const stageRef = useRef<HTMLDivElement>(null);
  const parallaxFrame = useRef(0);

  const onStagePointer = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    cancelAnimationFrame(parallaxFrame.current);
    parallaxFrame.current = requestAnimationFrame(() => {
      stage.style.setProperty('--px', px.toFixed(3));
      stage.style.setProperty('--py', py.toFixed(3));
    });
  };

  return (
    <div className="auth-stage" ref={stageRef} onPointerMove={onStagePointer} data-theme="dark">
      <aside className="auth-showcase" aria-hidden="true">
        <picture className="auth-art">
          <source media="(max-width: 959px)" srcSet={heroMobileImg} />
          <img data-glisse-backdrop="" src={heroImg} alt="" width="1672" height="941" />
        </picture>
        <SignalField className="auth-signals" layout={AUTH_LAYOUT} />
        <div className="auth-showcase-copy">
          <p className="auth-showcase-title"><TypewriterText key={heroTitle} text={heroTitle} mutedLines={[0]} /></p>
          <p className="auth-showcase-detail">{appDescription || t('plan.subtitle')}</p>
          <div className="auth-clients">
            <span className="auth-client-stack">
              {SHOWCASE_CLIENTS.map((app) => (
                <img key={app.name} src={app.icon} alt="" width="32" height="32" />
              ))}
            </span>
            <span>{t('landing.clientsTitle')}</span>
          </div>
        </div>
      </aside>

      <div className="auth-panel">
        <header className="auth-top">
          <Link to="/" className="auth-brand" aria-label={`${appName} · ${t('auth.backHome')}`}>
            <ArrowLeft className="auth-back" size={18} aria-hidden="true" />
            <BrandMark logo={logo} />
            {appName}
          </Link>
          <TopControls hideTheme />
        </header>

        <main className="auth-main">
          <Glass variant="regular" className="auth-card">{children}</Glass>
        </main>

        <footer className="auth-footer">© {new Date().getFullYear()} {appName}</footer>
      </div>
    </div>
  );
}
