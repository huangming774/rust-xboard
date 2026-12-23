import { SegmentedControl } from 'glisse';
import { AppWindow, ArrowUpRight, Check, Copy, Globe, MousePointer2 } from 'lucide-react';
import { type ComponentType, type CSSProperties, type PointerEvent, useEffect, useRef, useState } from 'react';
import { PROTOCOLS } from '@/components/landing/ClientMarquee';
import { CLIENT_APPS, type ClientApp, PLATFORM_CLIENTS } from '@/components/landing/clients';
import type { LandingBentoConfig } from '@/lib/site-config';

type Translate = (key: string, params?: Record<string, string | number>) => string;

function GithubMark({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

const SOURCE_META: Record<ClientApp['source'], { label: string; Icon: ComponentType<{ size?: number }> }> = {
  github: { label: 'GitHub', Icon: GithubMark },
  appstore: { label: 'App Store', Icon: AppWindow },
  site: { label: 'Website', Icon: Globe },
};

const GLYPHS = '+=2t*:';
const USAGE = { used: 186, total: 300, days: 23 };

/** Pointer-driven tilt plus a soft light that follows the cursor. */
function onTilt(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse') return;
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  el.style.setProperty('--mx', `${x}px`);
  el.style.setProperty('--my', `${y}px`);
  el.style.setProperty('--ry', `${((x / rect.width) - 0.5) * 5}deg`);
  el.style.setProperty('--rx', `${(0.5 - (y / rect.height)) * 5}deg`);
}

function onTiltEnd(e: PointerEvent<HTMLElement>) {
  e.currentTarget.style.setProperty('--rx', '0deg');
  e.currentTarget.style.setProperty('--ry', '0deg');
}

const cardProps = { onPointerMove: onTilt, onPointerLeave: onTiltEnd, 'data-reveal': '' };

function PlatformCard({ t, config }: { t: Translate; config?: LandingBentoConfig }) {
  const [platform, setPlatform] = useState<string>('windows');
  const current = PLATFORM_CLIENTS.find((p) => p.value === platform) ?? PLATFORM_CLIENTS[0];
  return (
    <article className="landing-bento-card landing-bento-platform" {...cardProps}>
      <div className="landing-bento-copy">
        <h3>{config?.platform_title?.trim() || t('landing.platformTitle')}</h3>
        <p>{config?.platform_detail?.trim() || t('landing.platformDetail')}</p>
      </div>
      <div className="landing-platform-scroll">
        <SegmentedControl
          className="landing-platform-switch"
          aria-label={t('landing.platformTitle')}
          items={PLATFORM_CLIENTS.map(({ value, label }) => ({ value, label }))}
          value={platform}
          onValueChange={setPlatform}
        />
      </div>
      <ul className="landing-client-grid" key={platform}>
        {current.clients.map((id, i) => {
          const app = CLIENT_APPS[id];
          const source = SOURCE_META[app.source];
          return (
            <li key={id} style={{ '--i': i } as CSSProperties}>
              <a href={app.href} target="_blank" rel="noopener noreferrer">
                <img className="landing-client-icon" src={app.icon} alt="" width="36" height="36" loading="lazy" decoding="async" />
                <span className="landing-client-name">
                  {app.name}
                  <small><source.Icon size={12} />{app.source === 'site' ? t('landing.officialSite') : source.label}</small>
                </span>
                <ArrowUpRight className="landing-client-arrow" size={16} aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

function ProtocolCard({ t, config }: { t: Translate; config?: LandingBentoConfig }) {
  const [index, setIndex] = useState(0);
  const [display, setDisplay] = useState<string>(PROTOCOLS[0]);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % PROTOCOLS.length), 2600);
    return () => window.clearInterval(timer);
  }, []);

  // Decode the next protocol name out of signal glyphs.
  useEffect(() => {
    const target = PROTOCOLS[index];
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(target);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 520);
      const revealed = Math.floor(p * target.length);
      setDisplay(Array.from(target, (ch, i) => (i < revealed || ch === ' ' ? ch : GLYPHS[(i + Math.floor(now / 50)) % GLYPHS.length])).join(''));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [index]);

  return (
    <article className="landing-bento-card landing-bento-protocol" {...cardProps}>
      <div className="landing-bento-copy">
        <h3>{config?.protocol_title?.trim() || t('landing.protocolTitle')}</h3>
        <p>{config?.protocol_detail?.trim() || t('landing.protocolDetail')}</p>
      </div>
      <p className="landing-protocol-current" aria-hidden="true">{display}</p>
      <ul className="landing-protocol-list">
        {PROTOCOLS.map((name, i) => (
          <li key={name} data-active={i === index ? '' : undefined}>{name}</li>
        ))}
      </ul>
    </article>
  );
}

function ImportCard({ t, config }: { t: Translate; config?: LandingBentoConfig }) {
  const host = typeof window === 'undefined' ? 'example.com' : window.location.host;
  return (
    <article className="landing-bento-card landing-bento-import" {...cardProps}>
      <div className="landing-bento-copy">
        <h3>{config?.import_title?.trim() || t('landing.importTitle')}</h3>
        <p>{config?.import_detail?.trim() || t('landing.importDetail')}</p>
      </div>
      <div className="landing-import-demo" aria-hidden="true">
        <div className="landing-import-field">
          <span className="landing-import-url">{`https://${host}/s/`}<i>••••••••••••</i></span>
          <span className="landing-import-copy">
            <span className="is-idle"><Copy size={15} /></span>
            <span className="is-done"><Check size={15} />{t('landing.importCopied')}</span>
          </span>
          <MousePointer2 className="landing-import-cursor" size={20} fill="currentColor" />
        </div>
        <div className="landing-import-beam" />
        <div className="landing-import-toast">
          <img className="landing-client-icon" src={CLIENT_APPS.clashVergeRev.icon} alt="" width="36" height="36" />
          <span>
            <strong>{t('landing.importDone')}</strong>
            <small>Clash Verge Rev</small>
          </span>
          <Check size={16} />
        </div>
      </div>
    </article>
  );
}

function UsageCard({ t, config }: { t: Translate; config?: LandingBentoConfig }) {
  const used = config?.demo_used_gb && config.demo_used_gb > 0 ? config.demo_used_gb : USAGE.used;
  const total = config?.demo_total_gb && config.demo_total_gb > 0 ? config.demo_total_gb : USAGE.total;
  const days = config?.demo_reset_days && config.demo_reset_days > 0 ? config.demo_reset_days : USAGE.days;
  const ratio = Math.min(1, used / Math.max(1, total));
  return (
    <article className="landing-bento-card landing-bento-usage" {...cardProps}>
      <div className="landing-bento-copy">
        <h3>{config?.usage_title?.trim() || t('landing.usageTitle')}</h3>
        <p>{config?.usage_detail?.trim() || t('landing.usageDetail2')}</p>
      </div>
      <figure className="landing-usage-demo">
        <figcaption>{t('landing.usagePreview')}</figcaption>
        <div className="landing-usage-ring" style={{ '--ratio': ratio } as CSSProperties}>
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <defs>
              <linearGradient id="landing-ring" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#a0e5ff" />
                <stop offset="100%" stopColor="#e1efd2" />
              </linearGradient>
            </defs>
            <circle cx="60" cy="60" r="52" className="track" />
            <circle cx="60" cy="60" r="52" className="value" pathLength="100" />
          </svg>
          <p>
            <strong className="landing-count" style={{ '--to': used } as CSSProperties}>{used}</strong>
            <span>/ {total} GB</span>
          </p>
        </div>
        <dl className="landing-usage-stats">
          <div>
            <dt>{t('landing.usageUsed')}</dt>
            <dd>{Math.round(ratio * 100)}%</dd>
          </div>
          <div>
            <dt>{t('landing.usageReset')}</dt>
            <dd>{t('landing.days', { n: days })}</dd>
          </div>
        </dl>
        <ol className="landing-usage-bars" aria-hidden="true">
          {[34, 52, 41, 68, 59, 77, 46, 63, 88, 54, 72, 95, 61, 80].map((h, i) => (
            <li key={i} style={{ '--h': `${h}%`, '--i': i } as CSSProperties} />
          ))}
        </ol>
      </figure>
    </article>
  );
}

export function FeatureBento({ t, config }: { t: Translate; config?: LandingBentoConfig }) {
  const gridRef = useRef<HTMLDivElement>(null);

  // Start the one-shot demo animations (ring fill, counter, bars) when the grid scrolls into view.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        grid.dataset.inview = '';
        io.disconnect();
      }
    }, { threshold: 0.25 });
    io.observe(grid);
    return () => io.disconnect();
  }, []);

  return (
    <section className="landing-section landing-container landing-bento" aria-labelledby="landing-bento-title">
      <div className="landing-section-head" data-reveal="">
        <h2 id="landing-bento-title">{t('landing.bentoTitle')}</h2>
        <p>{t('landing.bentoDetail')}</p>
      </div>
      <div className="landing-bento-grid" ref={gridRef}>
        <PlatformCard t={t} config={config} />
        <ProtocolCard t={t} config={config} />
        <ImportCard t={t} config={config} />
        <UsageCard t={t} config={config} />
      </div>
    </section>
  );
}
