import { CLIENT_APPS, MARQUEE_CLIENTS } from '@/components/landing/clients';

const PROTOCOLS = ['VLESS Reality', 'Hysteria2', 'TUIC', 'Trojan', 'Shadowsocks 2022', 'VMess', 'AnyTLS', 'Hysteria'];

function ClientRow() {
  return (
    <div className="landing-marquee-row is-client">
      {/* Two copies make the loop seamless; the second is decorative and skipped by keyboard / screen readers. */}
      {[0, 1].map((copy) => (
        <ul key={copy} aria-hidden={copy === 1 ? 'true' : undefined}>
          {MARQUEE_CLIENTS.map((id) => {
            const app = CLIENT_APPS[id];
            return (
              <li key={id}>
                <a href={app.href} target="_blank" rel="noopener noreferrer" tabIndex={copy === 1 ? -1 : undefined}>
                  <img src={app.icon} alt="" width="32" height="32" loading="lazy" decoding="async" />
                  {app.name}
                </a>
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
}

function ProtocolRow() {
  return (
    <div className="landing-marquee-row is-protocol" data-reverse="">
      {[0, 1].map((copy) => (
        <ul key={copy} aria-hidden={copy === 1 ? 'true' : undefined}>
          {PROTOCOLS.map((name) => <li key={name}>{name}</li>)}
        </ul>
      ))}
    </div>
  );
}

/** Two counter-scrolling strips of supported clients and protocols. Hover pauses them. */
export function ClientMarquee({ title }: { title: string }) {
  return (
    <section className="landing-marquee" aria-label={title}>
      <p className="landing-marquee-title">{title}</p>
      <ClientRow />
      <ProtocolRow />
    </section>
  );
}

export { PROTOCOLS };
