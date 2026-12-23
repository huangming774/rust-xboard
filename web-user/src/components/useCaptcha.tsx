import { useEffect, useRef, useState } from 'react';
import { ApiRequestError, type Schemas } from '@/api/client';
import { useI18n } from '@/providers/i18n';

type Gate = {
  render: (element: HTMLElement, options: Record<string, unknown>) => number | string;
  reset: (widget: string | number) => void;
  remove?: (widget: string | number) => void;
  ready?: (cb: () => void) => void;
  execute?: (siteKey: string, options: { action: string }) => Promise<string>;
};
type CaptchaBody = { turnstile_token?: string; recaptcha_data?: string; recaptcha_v3_token?: string };
const scripts = new Map<string, Promise<Gate>>();

function loadGate(turnstile: boolean, render: string) {
  const src = (turnstile ? 'https://challenges.cloudflare.com/turnstile/v0/api.js' :
    'https://www.google.com/recaptcha/api.js') + '?render=' + encodeURIComponent(render);
  const existing = scripts.get(src);
  if (existing) return existing;
  const pending = new Promise<Gate>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      scripts.delete(src);
      script.remove();
      reject(new Error('captcha.unavailable'));
    };
    const timer = window.setTimeout(fail, 15000);
    script.async = true;
    script.src = src;
    script.onerror = () => { clearTimeout(timer); fail(); };
    script.onload = () => {
      const api = window as Window & { grecaptcha?: Gate; turnstile?: Gate };
      const gate = turnstile ? api.turnstile : api.grecaptcha;
      if (!gate) { clearTimeout(timer); fail(); return; }
      const done = () => { clearTimeout(timer); resolve(gate); };
      if (gate.ready) gate.ready(done);
      else done();
    };
    document.head.appendChild(script);
  });
  scripts.set(src, pending);
  return pending;
}

export function useCaptcha(
  config: Schemas['GuestCommConfig'] | undefined,
  widgetAction?: 'send_code' | 'register',
) {
  const { t } = useI18n();
  const mount = useRef<HTMLDivElement>(null);
  const control = useRef<{ gate: Gate; id?: number | string } | null>(null);
  const token = useRef('');
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'waiting' | 'ready' | 'failed'>('loading');
  const enabled = config?.is_captcha === 1;
  const turnstile = config?.captcha_type === 'turnstile';
  const v3 = config?.captcha_type === 'recaptcha-v3';
  const key = turnstile ? config?.turnstile_site_key : v3 ? config?.recaptcha_v3_site_key : config?.recaptcha_site_key;

  useEffect(() => {
    if (!enabled) return;
    if (!key) { setStatus('failed'); return; }
    let active = true;
    const host = mount.current;
    setStatus('loading');
    void loadGate(turnstile, v3 ? key : 'explicit').then((gate) => {
      if (!active) return;
      if (v3) {
        control.current = { gate };
        setStatus('ready');
        return;
      }
      if (!host) return;
      setStatus('waiting');
      const child = document.createElement('div');
      host.replaceChildren(child);
      const id = gate.render(child, {
        sitekey: key,
        size: turnstile ? 'flexible' : 'compact',
        ...(turnstile && widgetAction ? { action: widgetAction } : {}),
        callback: (value: string) => { if (active) { token.current = value; setStatus('ready'); } },
        'expired-callback': () => { if (active) { token.current = ''; setStatus('waiting'); } },
        'error-callback': () => { if (active) { token.current = ''; setStatus('failed'); } },
      });
      control.current = { gate, id };
    }).catch(() => { if (active) setStatus('failed'); });
    return () => {
      active = false;
      const widget = control.current;
      if (widget?.id !== undefined) widget.gate.remove?.(widget.id);
      host?.replaceChildren();
      token.current = '';
      control.current = null;
    };
  }, [enabled, key, turnstile, v3, attempt, widgetAction]);

  const ready = !!config && (!enabled || status === 'ready');
  const consume = async (action: 'send_code' | 'register'): Promise<CaptchaBody> => {
    if (!ready) throw new ApiRequestError('captcha.required');
    if (!enabled) return {};
    const widget = control.current;
    if (v3 && key && widget?.gate.execute) {
      let timer = 0;
      try {
        const result = await Promise.race([
          widget.gate.execute(key, { action }),
          new Promise<string>((_, reject) => {
            timer = window.setTimeout(() => reject(new Error('captcha.unavailable')), 10_000);
          }),
        ]);
        if (result) return { recaptcha_v3_token: result };
      } catch { /* show retry below */ } finally {
        if (timer) window.clearTimeout(timer);
      }
      setStatus('failed');
      throw new ApiRequestError('captcha.unavailable');
    }
    const value = token.current;
    if (!value || widget?.id === undefined) throw new ApiRequestError('captcha.required');
    token.current = '';
    setStatus('waiting');
    widget.gate.reset(widget.id);
    return turnstile ? { turnstile_token: value } : { recaptcha_data: value };
  };

  const field = enabled ? (
    <div className="grid gap-1.5 text-sm" aria-live="polite">
      <div ref={mount} />
      {status === 'loading' && t('common.loading')}
      {status === 'failed' && <p role="alert">{t('captcha.unavailable')}{' '}
        <button type="button" className="text-brand underline" onClick={() => setAttempt((n) => n + 1)}>{t('common.retry')}</button>
      </p>}
    </div>
  ) : null;
  return { ready, consume, field };
}
