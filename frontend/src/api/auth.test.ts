import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  authenticate,
  getProfile,
  verifyEmail,
  resendVerification,
} from './auth';

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
const input = { email: 'sam@example.com', password: 'secret password' };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('account API failures', () => {
  it.each([
    json({ user: {}, session: {} }),
    json({
      user: {
        id: 'id',
        email: 'email',
        role: 'ROOT',
        firstName: 'Sam',
        lastName: 'Example',
      },
      session: {},
    }),
    new Response('<html>proxy failure</html>', {
      status: 502,
      headers: { 'Content-Type': 'text/html' },
    }),
    new Response('{broken', {
      headers: { 'Content-Type': 'application/json' },
    }),
  ])(
    'rejects malformed and non-JSON responses without exposing the body',
    async (response) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      await expect(authenticate('login', input)).rejects.toBeInstanceOf(
        ApiError,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('never sends unexpected role/identity fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ code: 'INVALID_REQUEST' }, 400)),
    );
    const request = {
      ...input,
      firstName: 'Sam',
      lastName: 'Example',
      role: 'ADMIN',
      id: 'attacker',
    };
    await expect(authenticate('signup', request)).rejects.toBeInstanceOf(
      ApiError,
    );
    const options = vi.mocked(fetch).mock.calls[0][1];
    expect(JSON.parse(String(options?.body))).toEqual({
      ...input,
      firstName: 'Sam',
      lastName: 'Example',
    });
    expect(options).toEqual(
      expect.objectContaining({
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      }),
    );
  });

  it('sanitizes network errors and does not retry signup', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('secret driver details')),
    );
    await expect(
      authenticate('signup', {
        ...input,
        firstName: 'Sam',
        lastName: 'Example',
      }),
    ).rejects.toThrow('The service is unavailable.');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('times out a stalled request without retrying it', async () => {
    vi.useFakeTimers();
    // Stub the timer-backed signal to make the full request deadline deterministic.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener('abort', () =>
              reject(new Error('timeout')),
            );
          }),
      ),
    );
    const pending = expect(authenticate('login', input)).rejects.toThrow(
      'The service is unavailable.',
    );
    await vi.advanceTimersByTimeAsync(30001);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('uses the configured API origin and sends the profile token only as a header', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com/api/');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ code: 'UNAUTHORIZED' }, 401)),
    );
    await expect(getProfile('private-token')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://api.example.com/api/users/me',
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer private-token',
          Accept: 'application/json',
        },
      }),
    );
  });
});

describe('organization profile contract', () => {
  const base = {
    id: 'user-id',
    email: 'sam@example.test',
    role: 'STANDARD',
    firstName: 'Sam',
    lastName: 'Example',
    bio: null,
    avatarUrl: null,
    createdAt: '2026-11-12T18:00:00Z',
  };
  it.each([null, 'OWNER', 'ADMIN'])(
    'accepts volunteer profile with organization role %s',
    async (role) => {
      const profile = {
        ...base,
        organizationId: role === null ? null : 'org-id',
        organizationRole: role,
      };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(profile)));
      await expect(getProfile('access')).resolves.toEqual(profile);
    },
  );
  it.each([
    { organizationId: null, organizationRole: 'OWNER' },
    { organizationId: 'org-id', organizationRole: null },
    { organizationId: 'org-id', organizationRole: 'STANDARD' },
    { organizationId: null },
  ])(
    'rejects invalid organization profile associations',
    async (association) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(json({ ...base, ...association })),
      );
      await expect(getProfile('access')).rejects.toMatchObject({
        code: 'INVALID_RESPONSE',
      });
    },
  );
});

describe('email verification contracts', () => {
  it('accepts pending signup without a session', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ status: 'VERIFICATION_REQUIRED' }, 202)),
    );
    await expect(
      authenticate('signup', {
        ...input,
        firstName: 'Sam',
        lastName: 'Example',
      }),
    ).resolves.toEqual({ status: 'VERIFICATION_REQUIRED' });
  });
  it.each([
    { status: 'EMAIL_VERIFIED' },
    { status: 'VERIFICATION_REQUIRED', session: {} },
    {},
    { user: {}, session: {} },
  ])('rejects malformed pending responses', async (body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(body, 202)));
    await expect(
      authenticate('signup', {
        ...input,
        firstName: 'Sam',
        lastName: 'Example',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('sends verification secrets only in the allowlisted POST body and honors cancellation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(json({ status: 'EMAIL_VERIFIED' })),
    );
    const controller = new AbortController();
    await verifyEmail(input.email, '123456', controller.signal);
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/auth/verify-email'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: input.email, code: '123456' }),
        cache: 'no-store',
        credentials: 'omit',
      }),
    );
    expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toContain('123456');
    vi.mocked(fetch).mockResolvedValue(
      json({ status: 'VERIFICATION_REQUEST_ACCEPTED' }, 202),
    );
    await resendVerification(input.email, controller.signal);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))).toEqual(
      { email: input.email },
    );
    controller.abort();
    await expect(
      verifyEmail(input.email, '123456', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
  it.each([
    ['VERIFICATION_INVALID', 400],
    ['AUTH_RATE_LIMITED', 429],
    ['AUTH_UNAVAILABLE', 503],
  ] as const)('sanitizes %s', async (code, status) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json({ code, message: 'private upstream output' }, status),
        ),
    );
    await expect(verifyEmail(input.email, '123456')).rejects.toMatchObject({
      code,
      status,
    });
    vi.mocked(fetch).mockResolvedValue(
      json({ code, message: 'private upstream output' }, status),
    );
    await expect(resendVerification(input.email)).rejects.not.toThrow(
      'private upstream output',
    );
  });
});
