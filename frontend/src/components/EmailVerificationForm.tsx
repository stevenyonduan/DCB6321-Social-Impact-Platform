import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, verifyEmail, resendVerification } from '../api/auth';
import { PageLink } from './PageLink';

// Match the reviewed provider minimum send interval; server/provider limits remain authoritative.
const RESEND_SECONDS = 60;
export function EmailVerificationForm({
  initialEmail = '',
  sent = false,
  onCorrectSignupDetails,
  onCompleteSignup,
}: {
  initialEmail?: string;
  sent?: boolean;
  onCorrectSignupDetails?: () => void;
  onCompleteSignup?: (
    email: string,
    code: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [verified, setVerified] = useState(false);
  const [pending, setPending] = useState<'verify' | 'resend' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(sent ? RESEND_SECONDS : 0);
  const active = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(
      () => setCooldown((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function send(action: 'verify' | 'resend') {
    if (active.current || (action === 'resend' && cooldown > 0)) return;
    const emailInput = form.current?.elements.namedItem('verificationEmail');
    if (
      !(emailInput instanceof HTMLInputElement) ||
      !emailInput.reportValidity()
    )
      return;
    const codeInput = form.current?.elements.namedItem('code');
    if (
      action === 'verify' &&
      (!(codeInput instanceof HTMLInputElement) || !codeInput.reportValidity())
    )
      return;
    const controller = new AbortController();
    active.current = controller;
    setPending(action);
    setError('');
    setMessage('');
    try {
      if (action === 'verify') {
        const code =
          codeInput instanceof HTMLInputElement ? codeInput.value : '';
        if (onCompleteSignup) {
          if (await onCompleteSignup(email, code, controller.signal)) return;
        } else {
          await verifyEmail(email, code, controller.signal);
        }
        if (!controller.signal.aborted) {
          form.current?.reset();
          setVerified(true);
        }
      } else {
        await resendVerification(email, controller.signal);
        if (!controller.signal.aborted) {
          setCooldown(RESEND_SECONDS);
          setMessage(
            'If registration can proceed, check your email for a verification code. If you already have an account, try logging in.',
          );
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(
          failure instanceof Error
            ? failure.message
            : 'Please try again later.',
        );
        if (failure instanceof ApiError && failure.status === 429)
          setCooldown(RESEND_SECONDS);
      }
    } finally {
      if (!controller.signal.aborted) {
        if (codeInput instanceof HTMLInputElement && action === 'verify')
          codeInput.value = '';
        active.current = null;
        setPending(null);
      }
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send('verify');
  }
  return (
    <section className="account-section">
      <div className="account-card">
        <h1>{verified ? 'Email verified' : 'Verify your email'}</h1>
        {verified ? (
          <>
            <p role="status">
              {onCompleteSignup
                ? 'Your email has been verified. Sign in with the password you chose to continue.'
                : 'Your email has been verified. Log in to finish setting up your account.'}
            </p>
            <PageLink
              page="login"
              className="button primary verification-continue"
            >
              Continue to Login
            </PageLink>
          </>
        ) : (
          <>
            <p className="account-subtitle">
              If registration can proceed, check your inbox and spam folder for
              a verification code. If you already have an account, try logging
              in.
            </p>
            <form ref={form} onSubmit={submit} aria-busy={pending !== null}>
              <label htmlFor="verification-email">
                Email address
                <input
                  id="verification-email"
                  name="verificationEmail"
                  type="email"
                  required
                  maxLength={255}
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={pending !== null}
                />
              </label>
              <label htmlFor="verification-code">
                Verification code
                <input
                  id="verification-code"
                  name="code"
                  required
                  pattern="[0-9]{6,10}"
                  minLength={6}
                  maxLength={10}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  disabled={pending !== null}
                />
              </label>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              {message && <p role="status">{message}</p>}
              <button
                className="button primary submit-button"
                type="submit"
                disabled={pending !== null}
              >
                {pending === 'verify' ? 'Verifying…' : 'Verify Email'}
              </button>
              <button
                className="button"
                type="button"
                onClick={() => void send('resend')}
                disabled={pending !== null || cooldown > 0}
              >
                {pending === 'resend'
                  ? 'Sending…'
                  : cooldown > 0
                    ? `Resend available in ${cooldown}s`
                    : 'Resend verification code'}
              </button>
              {pending && (
                <p role="status">
                  {pending === 'verify'
                    ? 'Checking your verification code…'
                    : 'Requesting a verification email…'}
                </p>
              )}
            </form>
            <p className="account-alternative">
              <PageLink page="login">Return to login</PageLink> ·{' '}
              <PageLink
                page="signup"
                onClick={(event) => {
                  if (
                    !event.defaultPrevented &&
                    event.button === 0 &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey
                  )
                    onCorrectSignupDetails?.();
                }}
              >
                Correct signup details
              </PageLink>
            </p>
          </>
        )}
      </div>
    </section>
  );
}
