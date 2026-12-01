export type AccountUser = {
  id: string;
  email: string;
  role: 'STANDARD' | 'ADMIN' | 'ORGANIZATION';
  firstName: string;
  lastName: string;
};

export type Profile = AccountUser & {
  bio: string | null;
  avatarUrl: string | null;
  organizationId: string | null;
  organizationRole: 'OWNER' | 'ADMIN' | null;
  createdAt: string;
};

export type ProfileUpdate = Partial<
  Pick<Profile, 'firstName' | 'lastName' | 'bio'>
>;

export type AuthResult = {
  user: AccountUser;
  session: {
    accessToken: string;
    refreshToken: string;
    tokenType: string;
    expiresIn: number;
    expiresAt: number;
  };
};

export type SignupPendingResult = { status: 'VERIFICATION_REQUIRED' };
export type EmailVerificationResult = { status: 'EMAIL_VERIFIED' };
export type ResendVerificationResult = {
  status: 'VERIFICATION_REQUEST_ACCEPTED';
};

export type Credentials = { email: string; password: string };
export type Signup = Credentials & { firstName: string; lastName: string };

const messages: Record<string, string> = {
  INVALID_REQUEST: 'Please check your details and try again.',
  INVALID_CREDENTIALS: 'Invalid email or password.',
  SIGNUP_CONFLICT:
    'Registration could not proceed. Try logging in or contact support.',
  REQUEST_TOO_LARGE: 'Your request is too large. Please check your details.',
  AUTH_RATE_LIMITED: 'Too many attempts. Please wait before trying again.',
  ACCOUNT_PROVISIONING_FAILED:
    'Your account setup could not finish. Contact support before signing up again.',
  ACCOUNT_PROVISIONING_REQUIRED:
    'Your account setup needs attention. If your email is verified, try logging in again or contact support.',
  ACCOUNT_UNAVAILABLE:
    'Your profile is temporarily unavailable. Please try again.',
  VERIFICATION_INVALID: 'The verification code is invalid or expired.',
  EMAIL_NOT_VERIFIED: 'Verify your email before logging in.',
  UNAUTHORIZED: 'Your session has expired. Please log in again.',
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(
      messages[code] ?? 'The service is unavailable. Please try again later.',
    );
    this.name = 'ApiError';
  }
}

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function account(value: unknown): value is AccountUser {
  return (
    object(value) &&
    ['id', 'email', 'firstName', 'lastName'].every(
      (key) => typeof value[key] === 'string' && value[key].length > 0,
    ) &&
    typeof value.role === 'string' &&
    ['STANDARD', 'ADMIN', 'ORGANIZATION'].includes(value.role)
  );
}

function authResult(value: unknown): value is AuthResult {
  if (!object(value) || !account(value.user) || !object(value.session))
    return false;
  const session = value.session;
  return (
    ['accessToken', 'refreshToken'].every(
      (key) => typeof session[key] === 'string' && session[key].length > 0,
    ) &&
    session.tokenType === 'bearer' &&
    typeof session.expiresIn === 'number' &&
    Number.isSafeInteger(session.expiresIn) &&
    session.expiresIn > 0 &&
    typeof session.expiresAt === 'number' &&
    Number.isSafeInteger(session.expiresAt) &&
    session.expiresAt > Date.now() / 1000
  );
}

export function isProfile(value: unknown): value is Profile {
  if (!account(value)) return false;
  const record = value as unknown as Record<string, unknown>;
  return (
    ['bio', 'avatarUrl', 'organizationId'].every(
      (key) => record[key] === null || typeof record[key] === 'string',
    ) &&
    (record.organizationRole === null ||
      record.organizationRole === 'OWNER' ||
      record.organizationRole === 'ADMIN') &&
    (record.organizationId === null) === (record.organizationRole === null) &&
    typeof record.createdAt === 'string' &&
    Number.isFinite(Date.parse(record.createdAt))
  );
}

export function apiFetch(
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(30000);
  const base = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');
  return fetch(`${base}${path}`, {
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  });
}

export async function request<T>(
  path: string,
  init: RequestInit,
  validate: (value: unknown) => value is T,
  signal?: AbortSignal,
): Promise<T> {
  try {
    const response = await apiFetch(path, init, signal);
    if (signal?.aborted)
      throw new DOMException('Request cancelled', 'AbortError');
    let body: unknown;
    if (response.status !== 204) {
      const contentType = response.headers
        .get('Content-Type')
        ?.split(';')[0]
        .trim()
        .toLowerCase();
      if (contentType !== 'application/json')
        throw new ApiError(response.status, 'INVALID_RESPONSE');
      body = await response.json();
    }
    if (!response.ok) {
      throw new ApiError(
        response.status,
        object(body) && typeof body.code === 'string'
          ? body.code
          : 'UNKNOWN_ERROR',
      );
    }
    if (!validate(body))
      throw new ApiError(response.status, 'INVALID_RESPONSE');
    return body;
  } catch (error) {
    if (signal?.aborted)
      throw new DOMException('Request cancelled', 'AbortError');
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, 'SERVICE_UNAVAILABLE');
  }
}

export function authenticate(
  mode: 'login',
  input: Credentials,
  signal?: AbortSignal,
): Promise<AuthResult>;
export function authenticate(
  mode: 'signup',
  input: Signup,
  signal?: AbortSignal,
): Promise<SignupPendingResult>;
export function authenticate(
  mode: 'login' | 'signup',
  input: Signup | Credentials,
  signal?: AbortSignal,
) {
  // Construct the allowlist explicitly: never forward role or identity fields.
  const body =
    mode === 'signup' && 'firstName' in input
      ? {
          email: input.email,
          password: input.password,
          firstName: input.firstName,
          lastName: input.lastName,
        }
      : { email: input.email, password: input.password };
  return request(
    `/auth/${mode}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    },
    mode === 'signup'
      ? (value: unknown): value is AuthResult | SignupPendingResult =>
          statusResult(value, 'VERIFICATION_REQUIRED')
      : (value: unknown): value is AuthResult | SignupPendingResult =>
          authResult(value),
    signal,
  );
}

export function getProfile(accessToken: string, signal?: AbortSignal) {
  return request(
    '/users/me',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    isProfile,
    signal,
  );
}

export async function updateProfile(
  { firstName, lastName, bio }: ProfileUpdate,
  accessToken: string,
  signal: AbortSignal,
) {
  const body = JSON.stringify({ firstName, lastName, bio });
  if (new TextEncoder().encode(body).length > 16_384)
    throw new ApiError(413, 'REQUEST_TOO_LARGE');

  return request(
    '/users/me',
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    },
    isProfile,
    signal,
  );
}

function statusResult<S extends string>(
  value: unknown,
  status: S,
): value is { status: S } {
  return (
    object(value) && Object.keys(value).length === 1 && value.status === status
  );
}

export function verifyEmail(email: string, code: string, signal?: AbortSignal) {
  return request(
    '/auth/verify-email',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ email, code }),
    },
    (value: unknown): value is EmailVerificationResult =>
      statusResult(value, 'EMAIL_VERIFIED'),
    signal,
  );
}

export async function completeSignup(
  email: string,
  code: string,
  signal: AbortSignal,
) {
  try {
    return await request(
      '/auth/complete-signup',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ email, code }),
      },
      (value: unknown): value is AuthResult | EmailVerificationResult =>
        authResult(value) || statusResult(value, 'EMAIL_VERIFIED'),
      signal,
    );
  } catch (failure) {
    // The older server has no completion route and cannot have consumed the code.
    if (failure instanceof ApiError && failure.status === 404)
      return verifyEmail(email, code, signal);
    throw failure;
  }
}

export function resendVerification(email: string, signal?: AbortSignal) {
  return request(
    '/auth/resend-verification',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ email }),
    },
    (value: unknown): value is ResendVerificationResult =>
      statusResult(value, 'VERIFICATION_REQUEST_ACCEPTED'),
    signal,
  );
}
