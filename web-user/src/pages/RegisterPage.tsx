import { useCaptcha } from '@/components/useCaptcha';
import { QueryFailure } from '@/components/QueryFailure';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, Ticket } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { ApiRequestError, apiClient, unwrapEnvelope } from '@/api/client';
import { AuthShell, PasswordMatchHint, PasswordStrengthMeter } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/providers/auth';
import { useI18n } from '@/providers/i18n';
import { useToast } from '@/providers/toast';

export function RegisterPage() {
  const { t } = useI18n();
  const { setAuthFromResponse } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [emailInput, setEmailInput] = useState('');
  const [selectedSuffix, setSelectedSuffix] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [cooldown, setCooldown] = useState(0);

  const guestConfig = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 300_000,
  });
  const captcha = useCaptcha(guestConfig.data);

  const whitelistSuffixes = useMemo(() => {
    const raw = guestConfig.data?.email_whitelist_suffix;
    return Array.isArray(raw) && raw.length > 0 ? raw : null;
  }, [guestConfig.data]);

  useEffect(() => {
    if (whitelistSuffixes && !selectedSuffix) {
      setSelectedSuffix(whitelistSuffixes[0] ?? '');
    }
  }, [whitelistSuffixes, selectedSuffix]);

  // Auto-fill `?code=` invitation parameter and record PV
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlCode = params.get('code')?.trim();
    if (!urlCode) return;
    setInviteCode(urlCode);
    void apiClient.POST('/api/v1/passport/comm/pv', {
      body: { invite_code: urlCode },
    });
  }, []);

  // 60-second verification code countdown timer
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const resolvedEmail = useMemo(() => {
    const trimmed = emailInput.trim();
    if (!whitelistSuffixes) return trimmed;
    const localPart = trimmed.split('@')[0] ?? '';
    return localPart && selectedSuffix ? `${localPart}@${selectedSuffix}` : '';
  }, [emailInput, whitelistSuffixes, selectedSuffix]);

  const sendCodeMutation = useMutation({
    mutationFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v1/passport/comm/sendEmailVerify', {
          body: { ...await captcha.consume('send_code'), email: resolvedEmail },
        }),
      ),
    onSuccess: () => {
      setCooldown(60);
      toast.success(t('auth.codeSent'));
    },
    onError: (err) => {
      toast.error(err instanceof ApiRequestError ? t(err.message) : t('Request failed, please try again later'));
    },
  });

  const registerMutation = useMutation({
    mutationFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v1/passport/auth/register', {
          body: {
            ...await captcha.consume('register'),
            email: resolvedEmail,
            password,
            email_code: emailCode.trim() || null,
            invite_code: inviteCode.trim() || null,
          },
        }),
      ),
    onSuccess: (authData) => {
      setAuthFromResponse(authData);
      void navigate({ to: '/dashboard' });
    },
    onError: (err) => {
      toast.error(err instanceof ApiRequestError ? t(err.message) : t('Register failed'));
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      toast.error(t('auth.passwordTooShort'));
      return;
    }
    if (password !== confirmPassword) {
      toast.error(t('auth.passwordMismatch'));
      return;
    }
    registerMutation.mutate();
  };

  const isEmailVerify = guestConfig.data?.is_email_verify === 1;
  const isInviteForce = guestConfig.data?.is_invite_force === 1;

  return (
    <AuthShell
      appName={guestConfig.data?.app_name}
      appDescription={guestConfig.data?.app_description}
      logo={guestConfig.data?.logo}
    >
      <title>{`${guestConfig.data?.app_name || 'Xboard'} | ${t('auth.registerTitle')}`}</title>

      <div className="auth-heading">
        <h1>{t('auth.registerTitle')}</h1>
        <p>{t('auth.registerSubtitle')}</p>
      </div>

      {guestConfig.isError && <QueryFailure query={guestConfig} />}
      <form onSubmit={handleSubmit} className="auth-form">
        <div className="auth-field">
          <Label htmlFor="reg-email">{t('auth.email')}</Label>
          {whitelistSuffixes ? (
            <div className="auth-row">
              <Input
                id="reg-email"
                size="lg"
                required
                autoCapitalize="none"
                icon={<Mail aria-hidden="true" />}
                value={emailInput}
                onValueChange={(value) => setEmailInput(value.replace(/@.*/, ''))}
                placeholder="username"
              />
              <Select
                aria-label={t('auth.email')}
                size="lg"
                value={selectedSuffix}
                onValueChange={(next) => setSelectedSuffix(next ?? '')}
                items={whitelistSuffixes.map((suffix) => ({ value: suffix, label: `@${suffix}` }))}
                className="shrink-0"
              />
            </div>
          ) : (
            <Input
              id="reg-email"
              size="lg"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              required
              icon={<Mail aria-hidden="true" />}
              value={emailInput}
              onValueChange={setEmailInput}
              placeholder={t('auth.emailPlaceholder')}
            />
          )}
        </div>

        {captcha.field}

        {isEmailVerify && (
          <div className="auth-field">
            <Label htmlFor="reg-code">{t('auth.emailCode')}</Label>
            <div className="auth-row">
              <Input
                id="reg-code"
                size="lg"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                icon={<ShieldCheck aria-hidden="true" />}
                value={emailCode}
                onValueChange={setEmailCode}
                placeholder={t('auth.emailCodePlaceholder')}
                className="tabular-nums"
              />
              <Button
                type="button"
                variant="outline"
                size="lg"
                loading={sendCodeMutation.isPending}
                disabled={!resolvedEmail || cooldown > 0 || !captcha.ready || registerMutation.isPending}
                onClick={() => sendCodeMutation.mutate()}
                className="shrink-0 tabular-nums"
              >
                {cooldown > 0 ? t('auth.resendIn', { sec: cooldown }) : t('auth.sendCode')}
              </Button>
            </div>
          </div>
        )}

        <div className="auth-field">
          <Label htmlFor="reg-password">{t('auth.password')}</Label>
          <Input
            id="reg-password"
            size="lg"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={8}
            required
            icon={<LockKeyhole aria-hidden="true" />}
            trailing={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('login.showPassword')}
                aria-pressed={showPassword}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
            }
            value={password}
            onValueChange={setPassword}
            placeholder={t('auth.passwordPlaceholder')}
          />
          <PasswordStrengthMeter password={password} />
        </div>

        <div className="auth-field">
          <Label htmlFor="reg-confirm">{t('auth.confirmPassword')}</Label>
          <Input
            id="reg-confirm"
            size="lg"
            type={showConfirmPassword ? 'text' : 'password'}
            autoComplete="new-password"
            minLength={8}
            required
            icon={<LockKeyhole aria-hidden="true" />}
            trailing={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('login.showPassword')}
                aria-pressed={showConfirmPassword}
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
              >
                {showConfirmPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
            }
            value={confirmPassword}
            onValueChange={setConfirmPassword}
            placeholder={t('auth.passwordPlaceholder')}
          />
          <PasswordMatchHint password={password} confirmPassword={confirmPassword} />
        </div>

        <div className="auth-field">
          <Label htmlFor="reg-invite">
            {isInviteForce ? t('auth.inviteCodeRequired') : t('auth.inviteCodeOptional')}
          </Label>
          <Input
            id="reg-invite"
            size="lg"
            required={isInviteForce}
            icon={<Ticket aria-hidden="true" />}
            value={inviteCode}
            onValueChange={setInviteCode}
            placeholder={t('auth.inviteCode')}
          />
        </div>

        <Button
          type="submit"
          size="lg"
          className="auth-submit w-full"
          disabled={!captcha.ready || sendCodeMutation.isPending}
          loading={registerMutation.isPending}
        >
          {t('auth.registerBtn')}
        </Button>

        {guestConfig.data?.tos_url && (
          <p className="auth-tos">
            <a
              href={guestConfig.data.tos_url}
              target="_blank"
              rel="noreferrer"
            >
              {t('auth.agreeTos')}
            </a>
          </p>
        )}
      </form>

      <div className="auth-switch">
        <span>{t('auth.hasAccount')} </span>
        <Link to="/login">
          {t('auth.goLogin')}
        </Link>
      </div>
    </AuthShell>
  );
}
