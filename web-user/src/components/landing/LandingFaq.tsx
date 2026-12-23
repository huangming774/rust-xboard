import { Plus } from 'lucide-react';
import type { LandingFaqItem } from '@/lib/site-config';

const FAQ_KEYS = [1, 2, 3, 4, 5] as const;

/** Exclusive accordion built on native <details name>, supporting custom dynamic FAQs from admin Site Builder. */
export function LandingFaq({
  t,
  items,
}: {
  t: (key: string) => string;
  items?: LandingFaqItem[];
}) {
  const customItems = items?.filter((item) => item.q.trim() && item.a.trim());
  const list =
    customItems && customItems.length > 0
      ? customItems
      : FAQ_KEYS.map((n) => ({
          id: `default-${n}`,
          q: t(`landing.faq${n}q`),
          a: t(`landing.faq${n}a`),
        }));

  return (
    <section className="landing-section landing-container landing-faq" aria-labelledby="landing-faq-title">
      <h2 id="landing-faq-title" data-reveal="">{t('landing.faqTitle')}</h2>
      <div className="landing-faq-list">
        {list.map((item, idx) => (
          <details key={item.id || idx} name="landing-faq" data-reveal="" open={idx === 0}>
            <summary>
              <span>{item.q}</span>
              <Plus size={18} aria-hidden="true" />
            </summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
