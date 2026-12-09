import { Plus } from 'lucide-react';

const FAQ_KEYS = [1, 2, 3, 4, 5] as const;

/** Exclusive accordion built on native <details name>, so it works without JS. */
export function LandingFaq({ t }: { t: (key: string) => string }) {
  return (
    <section className="landing-section landing-container landing-faq" aria-labelledby="landing-faq-title">
      <h2 id="landing-faq-title" data-reveal="">{t('landing.faqTitle')}</h2>
      <div className="landing-faq-list">
        {FAQ_KEYS.map((n) => (
          <details key={n} name="landing-faq" data-reveal="" open={n === 1}>
            <summary>
              <span>{t(`landing.faq${n}q`)}</span>
              <Plus size={18} aria-hidden="true" />
            </summary>
            <p>{t(`landing.faq${n}a`)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
