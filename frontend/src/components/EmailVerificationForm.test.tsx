// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  act,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailVerificationForm } from './EmailVerificationForm';
import { verifyEmail, resendVerification, ApiError } from '../api/auth';
vi.mock('../api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/auth')>()),
  verifyEmail: vi.fn(),
  resendVerification: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('email verification form', () => {
  it('works with no retained signup state and never persists credentials', async () => {
    vi.mocked(verifyEmail).mockResolvedValue({ status: 'EMAIL_VERIFIED' });
    const storage = vi.spyOn(Storage.prototype, 'setItem');
    const view = render(<EmailVerificationForm />);
    expect(
      (screen.getByLabelText('Email address') as HTMLInputElement).value,
    ).toBe('');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'a@example.test');
    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify Email' }));
    await screen.findByText(
      'Your email has been verified. Log in to finish setting up your account.',
    );
    expect(verifyEmail).toHaveBeenCalledWith(
      'a@example.test',
      '123456',
      expect.any(AbortSignal),
    );
    expect(
      screen
        .getByRole('link', { name: 'Continue to Login' })
        .getAttribute('href'),
    ).toBe('/login');
    expect(storage).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain('123456');
    view.unmount();
    render(<EmailVerificationForm />);
    expect(
      (screen.getByLabelText('Email address') as HTMLInputElement).value,
    ).toBe('');
  });
  it('validates inputs before forwarding a request', async () => {
    render(<EmailVerificationForm />);
    await userEvent.click(screen.getByRole('button', { name: 'Verify Email' }));
    expect(verifyEmail).not.toHaveBeenCalled();
  });
  it('resends generically and enforces a cooldown', async () => {
    vi.useFakeTimers();
    vi.mocked(resendVerification).mockResolvedValue({
      status: 'VERIFICATION_REQUEST_ACCEPTED',
    });
    render(<EmailVerificationForm initialEmail="a@example.test" />);
    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Resend verification code' }),
      ),
    );
    expect(resendVerification).toHaveBeenCalledTimes(1);
    expect(
      (
        screen.getByRole('button', {
          name: 'Resend available in 60s',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    for (let i = 0; i < 60; i++)
      await act(async () => vi.advanceTimersByTime(1000));
    expect(
      (
        screen.getByRole('button', {
          name: 'Resend verification code',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(screen.getByRole('status').textContent).toContain(
      'If registration can proceed',
    );
  });
  it.each(['VERIFICATION_INVALID', 'AUTH_RATE_LIMITED', 'AUTH_UNAVAILABLE'])(
    'shows safe %s errors',
    async (code) => {
      vi.mocked(verifyEmail).mockRejectedValue(
        new ApiError(code === 'AUTH_RATE_LIMITED' ? 429 : 400, code),
      );
      render(<EmailVerificationForm initialEmail="a@example.test" />);
      const user = userEvent.setup();
      await user.type(screen.getByLabelText('Verification code'), '123456');
      await user.click(screen.getByRole('button', { name: 'Verify Email' }));
      expect((await screen.findByRole('alert')).textContent).not.toContain(
        '123456',
      );
      expect(
        (screen.getByLabelText('Verification code') as HTMLInputElement).value,
      ).toBe('');
      if (code === 'AUTH_RATE_LIMITED')
        expect(
          (
            screen.getByRole('button', {
              name: /Resend available/,
            }) as HTMLButtonElement
          ).disabled,
        ).toBe(true);
    },
  );
  it('disables concurrent submissions and aborts requests on unmount', async () => {
    let signal: AbortSignal | undefined;
    vi.mocked(verifyEmail).mockImplementation((_email, _code, value) => {
      signal = value;
      return new Promise(() => {});
    });
    const view = render(
      <EmailVerificationForm initialEmail="a@example.test" />,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify Email' }));
    expect(
      (screen.getByRole('button', { name: 'Verifying…' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole('button', {
          name: 'Resend verification code',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Checking');
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
