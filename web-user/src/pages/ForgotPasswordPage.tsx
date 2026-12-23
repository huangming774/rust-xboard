import { useCaptcha } from '@/components/useCaptcha';
import { QueryFailure } from '@/components/QueryFailure';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiRequestError, apiClient, unwrapEnvelope } from '@/api/client';
import { AuthShell, PasswordMatchHint, PasswordStrengthMeter } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/providers/i18n';
import { useToast } from '@/providers/toast';

export function ForgotPasswordPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();

  const [email, setEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const guestConfig = useQuery({
    queryKey: ['guest', 'comm', 'config'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 300_000,
  });
  const captcha = useCaptcha(guestConfig.data, 'send_code');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const sendCodeMutation = useMutation({
    mutationFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v1/passport/comm/sendEmailVerify', {
          body: { ...await captcha.consume('send_code'), email: email.trim() },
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

  const resetMutation = useMutation({
    mutationFn: async () =>
      unwrapEnvelope(
        await apiClient.POST('/api/v1/passport/auth/forget', {
          body: {
            email: email.trim(),
            email_code: emailCode.trim(),
            password,
          },
        }),
      ),
    onSuccess: () => {
      toast.success(t('auth.resetSuccess'));
      void navigate({ to: '/login' });
    },
    onError: (err) => {
      toast.error(err instanceof ApiRequestError ? t(err.message) : t('Reset failed'));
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
    resetMutation.mutate();
  };

  return (
    <AuthShell
      appName={guestConfig.data?.app_name}
      appDescription={guestConfig.data?.app_description}
      logo={guestConfig.data?.logo}
    >
      <title>{`${guestConfig.data?.app_name || 'Xboard'} | ${t('auth.forgotTitle')}`}</title>

      <div className="auth-heading">
        <h1>{t('auth.forgotTitle')}</h1>
        <p>{t('auth.forgotSubtitle')}</p>
      </div>

      {guestConfig.isError && <QueryFailure query={guestConfig} />}
      <form onSubmit={handleSubmit} className="auth-form">
        <div className="auth-field">
          <Label htmlFor="forgot-email">{t('auth.email')}</Label>
          <Input
            id="forgot-email"
            size="lg"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            required
            icon={<Mail aria-hidden="true" />}
            value={email}
            onValueChange={setEmail}
            placeholder={t('auth.emailPlaceholder')}
          />
        </div>

        {captcha.field}

        <div className="auth-field">
          <Label htmlFor="forgot-code">{t('auth.emailCode')}</Label>
          <div className="auth-row">
            <Input
              id="forgot-code"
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
              disabled={!email.trim() || cooldown > 0 || !captcha.ready}
              onClick={() => sendCodeMutation.mutate()}
              className="shrink-0 tabular-nums"
            >
              {cooldown > 0 ? t('auth.resendIn', { sec: cooldown }) : t('auth.sendCode')}
            </Button>
          </div>
        </div>

        <div className="auth-field">
          <Label htmlFor="forgot-password">{t('auth.newPassword')}</Label>
          <Input
            id="forgot-password"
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
          <Label htmlFor="forgot-confirm">{t('auth.confirmPassword')}</Label>
          <Input
            id="forgot-confirm"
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

        <Button
          type="submit"
          size="lg"
          className="auth-submit w-full"
          loading={resetMutation.isPending}
        >
          {t('auth.resetBtn')}
        </Button>
      </form>

      <div className="auth-switch">
        <Link to="/login">
          {t('auth.goLogin')}
        </Link>
      </div>
    </AuthShell>
  );
}
