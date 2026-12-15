import {
  useExchangeOAuthCode,
  useForgotPassword,
  useLogin,
  usePublicAuthProviders,
} from '@/api/queries';
import { DockhubMark } from '@/components/patterns/DockhubLogo';
import { PasswordInput } from '@/components/patterns/PasswordInput';
import { useToast } from '@/components/patterns/useToast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { Separator } from '@/components/ui/separator';
import { Github, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type AuthView = 'login' | 'forgot' | '2fa';

function GoogleLogoIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" data-icon="inline-start" className={className}>
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1c.95-2.84 3.6-4.94 6.72-4.94Z"
      />
    </svg>
  );
}

function OpenIdLogoIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon="inline-start"
      className={className}
    >
      <path d="M12 3v18" />
      <path d="M12 6.5c4.7.5 8.5 2.7 8.5 5.5 0 2.5-3 4.6-7 5.3" />
      <path d="M10 17.3c-3.9-.7-6.5-2.8-6.5-5.3 0-2.4 2.7-4.4 6.5-5.2" />
      <path d="M19 9.5l2 2.2-2.6 1" />
    </svg>
  );
}

export function LoginPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const toast = useToast();
  const loginMutation = useLogin();
  const exchangeOAuth = useExchangeOAuthCode();
  const forgotMutation = useForgotPassword();
  const { data: publicProviders = [] } = usePublicAuthProviders();
  const oauthHandledRef = useRef(false);

  const [view, setView] = useState<AuthView>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (oauthHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthCode = params.get('oauth_code');
    const oauthError = params.get('oauth_error');
    if (!oauthCode && !oauthError) return;

    oauthHandledRef.current = true;
    params.delete('oauth_code');
    params.delete('oauth_error');
    const nextSearch = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`,
    );

    if (oauthError) {
      setErrorMsg(oauthError);
      return;
    }

    if (oauthCode) {
      exchangeOAuth.mutate(oauthCode, {
        onSuccess: (res) => {
          toast.push(`Signed in as ${res.user?.name ?? 'User'}`, 'Authenticated via SSO provider.');
          onAuthenticated();
        },
        onError: (err) => {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to complete SSO sign-in.');
        },
      });
    }
  }, [exchangeOAuth, onAuthenticated, toast]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    loginMutation.mutate(
      { email: email.trim(), password },
      {
        onSuccess: (res) => {
          if (res.requiresTwoFactor) {
            setOtp('');
            setView('2fa');
            return;
          }
          toast.push(`Signed in as ${res.user?.name ?? email.trim()}`, 'Welcome back to Dockhub.');
          onAuthenticated();
        },
        onError: (err) => {
          setErrorMsg(err instanceof Error ? err.message : 'Invalid email or password.');
        },
      },
    );
  };

  const handleVerify2fa = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    loginMutation.mutate(
      { email: email.trim(), password, totpCode: otp },
      {
        onSuccess: (res) => {
          toast.push(
            `Signed in as ${res.user?.name ?? email.trim()}`,
            'Two-factor authentication verified.',
          );
          onAuthenticated();
        },
        onError: (err) => {
          setErrorMsg(err instanceof Error ? err.message : 'Invalid 6-digit code.');
        },
      },
    );
  };

  const handleForgot = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    forgotMutation.mutate(email.trim(), {
      onSuccess: (res) => {
        toast.push('Reset Link Sent', res.message, 'info');
        setView('login');
      },
      onError: (err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to send reset email.');
      },
    });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-md flex-col gap-6">
        <div className="flex flex-col items-center gap-2.5 text-center">
          <DockhubMark size="lg" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-xl font-semibold tracking-tight text-foreground">
              Dockhub
            </h1>
            <p className="text-xs text-muted-foreground">
              Self-Hosted Multi-Server Docker Control Plane
            </p>
          </div>
        </div>

        <Card>
          {view === 'login' && (
            <>
              <CardHeader>
                <CardTitle>Sign in to Dockhub</CardTitle>
                <CardDescription>Sign in with your Email and Password or SSO</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <form onSubmit={handleLogin} className="flex flex-col gap-4">
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="login-email">Email</FieldLabel>
                      <InputGroup>
                        <InputGroupAddon>
                          <Mail />
                        </InputGroupAddon>
                        <InputGroupInput
                          id="login-email"
                          type="email"
                          required
                          autoComplete="email"
                          placeholder="Enter your email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </InputGroup>
                    </Field>
                    <Field>
                      <div className="flex items-center justify-between">
                        <FieldLabel htmlFor="login-password">Password</FieldLabel>
                        <Button
                          type="button"
                          variant="link"
                          size="xs"
                          className="h-auto px-0 text-xs text-brand"
                          onClick={() => {
                            setErrorMsg(null);
                            setView('forgot');
                          }}
                        >
                          Forgot password?
                        </Button>
                      </div>
                      <PasswordInput
                        id="login-password"
                        startAddon={<Lock />}
                        required
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </Field>
                  </FieldGroup>

                  {errorMsg && <FieldError>{errorMsg}</FieldError>}

                  <Button
                    type="submit"
                    variant="default"
                    disabled={loginMutation.isPending}
                    className="w-full"
                  >
                    {loginMutation.isPending ? 'Signing in...' : 'Sign In'}
                  </Button>
                </form>

                {publicProviders.length > 0 && (
                  <>
                    <div className="relative flex items-center justify-center py-1">
                      <Separator className="absolute inset-x-0" />
                      <span className="relative bg-card px-2 text-[11px] uppercase text-muted-foreground">
                        Or continue with SSO
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {publicProviders.map((provider) => (
                        <Button
                          key={provider.id}
                          variant="outline"
                          onClick={() => {
                            window.location.href = provider.redirectUrl;
                          }}
                        >
                          {provider.driver === 'google' && <GoogleLogoIcon />}
                          {provider.driver === 'github' && <Github data-icon="inline-start" />}
                          {provider.driver === 'oidc' && <OpenIdLogoIcon />}
                          <span>{provider.name}</span>
                        </Button>
                      ))}
                    </div>
                  </>
                )}
              </CardContent>
            </>
          )}

          {view === '2fa' && (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="size-5 shrink-0 text-brand" />
                  <CardTitle>Two-Factor Authentication</CardTitle>
                </div>
                <CardDescription>
                  Enter the 6-digit verification code from your authenticator app.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleVerify2fa} className="flex flex-col gap-4">
                  <div className="flex justify-center">
                    <InputOTP maxLength={6} value={otp} onChange={setOtp}>
                      <InputOTPGroup>
                        <InputOTPSlot index={0} />
                        <InputOTPSlot index={1} />
                        <InputOTPSlot index={2} />
                        <InputOTPSlot index={3} />
                        <InputOTPSlot index={4} />
                        <InputOTPSlot index={5} />
                      </InputOTPGroup>
                    </InputOTP>
                  </div>
                  {errorMsg && <FieldError className="text-center">{errorMsg}</FieldError>}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="flex-1"
                      onClick={() => {
                        setErrorMsg(null);
                        setView('login');
                      }}
                    >
                      Back
                    </Button>
                    <Button
                      type="submit"
                      variant="default"
                      disabled={loginMutation.isPending || otp.length < 6}
                      className="flex-1"
                    >
                      {loginMutation.isPending ? 'Verifying...' : 'Verify & Sign In'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </>
          )}

          {view === 'forgot' && (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <KeyRound className="size-5 shrink-0 text-brand" />
                  <CardTitle>Reset Password</CardTitle>
                </div>
                <CardDescription>
                  We will email you a password reset link that will allow you to choose a new one.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleForgot} className="flex flex-col gap-4">
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="forgot-email">Email</FieldLabel>
                      <Input
                        id="forgot-email"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </Field>
                  </FieldGroup>
                  {errorMsg && <FieldError>{errorMsg}</FieldError>}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="flex-1"
                      onClick={() => {
                        setErrorMsg(null);
                        setView('login');
                      }}
                    >
                      Back
                    </Button>
                    <Button
                      type="submit"
                      variant="default"
                      disabled={forgotMutation.isPending}
                      className="flex-1"
                    >
                      {forgotMutation.isPending ? 'Sending...' : 'Send Reset Link'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
