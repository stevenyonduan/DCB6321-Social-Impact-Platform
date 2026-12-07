import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { PageLink } from '../components/PageLink';
import { EmailVerificationForm } from '../components/EmailVerificationForm';
import type { Credentials, Signup } from '../api/auth';

export function Account({
  mode,
  onEnter,
  onCompleteSignup,
}: {
  mode: 'login' | 'signup';
  onEnter: (input: Credentials | Signup, signal: AbortSignal) => Promise<void>;
  onCompleteSignup: (
    email: string,
    code: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
}) {
  const signup = mode === 'signup';
  const [verificationEmail, setVerificationEmail] = useState<string | null>(
    null,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const first = String(fields.get('firstName') ?? '');
    const last = String(fields.get('lastName') ?? '');
    if (signup && (!first.trim() || !last.trim())) {
      setError('Please enter your first and last name.');
      return;
    }
    if (!String(fields.get('password') ?? '').trim()) {
      setError('Please enter your password.');
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError('');
    try {
      const credentials = {
        email: String(fields.get('email') ?? ''),
        password: String(fields.get('password') ?? ''),
      };
      await onEnter(
        signup
          ? { ...credentials, firstName: first, lastName: last }
          : credentials,
        controller.signal,
      );
      if (!controller.signal.aborted) {
        form.reset();
        if (signup) setVerificationEmail(credentials.email);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(
          failure instanceof Error
            ? failure.message
            : 'Sign-in could not be completed. Please try again.',
        );
        const password = form.elements.namedItem('password');
        if (password instanceof HTMLInputElement) password.value = '';
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = null;
        setPending(false);
      }
    }
  }

  if (verificationEmail !== null)
    return (
      <EmailVerificationForm
        initialEmail={verificationEmail}
        sent
        onCompleteSignup={onCompleteSignup}
        onCorrectSignupDetails={() => {
          setVerificationEmail(null);
          setShowPassword(false);
        }}
      />
    );

  return (
    <section className="account-section account-section-with-background">
      <div className="account-card">
        <nav className="account-switch" aria-label="Account access">
          <PageLink page="login" aria-current={!signup ? 'page' : undefined}>
            Log in
          </PageLink>
          <PageLink page="signup" aria-current={signup ? 'page' : undefined}>
            Sign up
          </PageLink>
        </nav>
        <div className="account-intro">
          <h1>
            {signup ? (
              <>
                <span className="wordmark-brown">Connect</span> +{' '}
                <span className="wordmark-green">Serve</span> +{' '}
                <span className="wordmark-purple">Impact</span>
              </>
            ) : (
              'Welcome back.'
            )}
          </h1>
          <p>Find your passion. Fuel your Purpose.</p>
        </div>
        <form onSubmit={submit} aria-busy={pending}>
          {signup && (
            <div className="name-fields">
              <label htmlFor="first-name">
                First name
                <input
                  id="first-name"
                  name="firstName"
                  placeholder="Alex"
                  required
                  maxLength={100}
                  autoComplete="given-name"
                  disabled={pending}
                />
              </label>
              <label htmlFor="last-name">
                Last name
                <input
                  id="last-name"
                  name="lastName"
                  placeholder="Morgan"
                  required
                  maxLength={100}
                  autoComplete="family-name"
                  disabled={pending}
                />
              </label>
            </div>
          )}
          <label htmlFor="email">
            Email address
            <input
              id="email"
              name="email"
              type="email"
              placeholder="you@example.com"
              required
              maxLength={255}
              autoComplete="username"
              disabled={pending}
            />
          </label>
          <label htmlFor="password">Password</label>
          <div className="password-field">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              placeholder="Enter your password"
              required
              maxLength={1024}
              autoComplete={signup ? 'new-password' : 'current-password'}
              disabled={pending}
            />
            <button
              type="button"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword(!showPassword)}
            >
              {showPassword ? (
                <EyeOff aria-hidden="true" />
              ) : (
                <Eye aria-hidden="true" />
              )}
            </button>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button primary submit-button"
            type="submit"
            disabled={pending}
          >
            {pending
              ? signup
                ? 'Creating account…'
                : 'Logging in…'
              : signup
                ? 'Create account'
                : 'Log in'}
            <ArrowRight aria-hidden="true" />
          </button>
        </form>
        {!signup && (
          <p className="account-alternative">
            Need to verify your email?{' '}
            <PageLink page="verify-email">
              Enter or resend a verification code
            </PageLink>
          </p>
        )}
        <p className="account-alternative">
          {signup ? 'Already part of the community?' : 'New to SOWCIAL?'}{' '}
          <PageLink page={signup ? 'login' : 'signup'} className="text-link">
            {signup ? 'Log in instead' : 'Join the community'}
          </PageLink>
        </p>
      </div>
    </section>
  );
}
