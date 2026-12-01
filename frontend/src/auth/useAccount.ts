import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  ApiError,
  authenticate,
  completeSignup,
  type AuthResult,
  getProfile,
  type Credentials,
  type Profile,
  type Signup,
} from '../api/auth';
import { authClient, forgetStoredSession } from './client';

type AccountState =
  | {
      status: 'loading' | 'anonymous' | 'signing-out';
      profile?: never;
      message?: string;
    }
  | { status: 'ready'; profile: Profile; accessToken: string; message?: never }
  | { status: 'error'; profile?: never; message: string };

export function useAccount() {
  const [state, setState] = useState<AccountState>({ status: 'loading' });
  const [retry, setRetry] = useState(0);
  const epoch = useRef(0);
  const request = useRef<AbortController | null>(null);
  const signingOut = useRef(false);
  const mounted = useRef(false);

  const expireSession = useCallback(() => {
    ++epoch.current;
    request.current?.abort();
    forgetStoredSession();
    setState({
      status: 'anonymous',
      message: 'Your session has expired. Please log in again.',
    });
  }, []);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    async function load(session: Session | null) {
      if (!active || signingOut.current) return;
      const generation = ++epoch.current;
      clearTimeout(expiry);
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      if (!session) {
        setState({ status: 'anonymous' });
        return;
      }
      const remaining = (session.expires_at ?? 0) * 1000 - Date.now();
      if (remaining <= 0) {
        forgetStoredSession();
        setState({
          status: 'anonymous',
          message: 'Your session has expired. Please log in again.',
        });
        return;
      }
      expiry = setTimeout(
        () => {
          if (!active || epoch.current !== generation) return;
          ++epoch.current;
          controller.abort();
          forgetStoredSession();
          setState({
            status: 'anonymous',
            message: 'Your session has expired. Please log in again.',
          });
        },
        Math.min(remaining, 2147483647),
      );
      setState({ status: 'loading' });
      try {
        const profile = await getProfile(
          session.access_token,
          controller.signal,
        );
        if (profile.id !== session.user.id)
          throw new ApiError(401, 'UNAUTHORIZED');
        if (active && epoch.current === generation)
          setState({
            status: 'ready',
            profile,
            accessToken: session.access_token,
          });
      } catch (error) {
        if (
          !active ||
          epoch.current !== generation ||
          controller.signal.aborted
        )
          return;
        if (error instanceof ApiError && error.status === 401) {
          forgetStoredSession();
          setState({ status: 'anonymous', message: error.message });
        } else {
          setState({
            status: 'error',
            message:
              error instanceof ApiError
                ? error.message
                : 'Your profile could not be loaded. Please try again.',
          });
        }
      }
    }
    // Keep callbacks synchronous: awaiting Auth calls inside them can deadlock SDK locks.
    Promise.resolve().then(async () => {
      if (!active) return;
      try {
        const client = authClient();
        const subscription = client.auth.onAuthStateChange((event, session) => {
          if (event !== 'INITIAL_SESSION')
            queueMicrotask(() => void load(session));
        });
        unsubscribe = () => subscription.data.subscription.unsubscribe();
        const { data, error } = await client.auth.getSession();
        if (!active) return;
        if (error) {
          forgetStoredSession();
          setState({
            status: 'anonymous',
            message: 'Your session could not be restored. Please log in again.',
          });
        } else {
          await load(data.session);
        }
      } catch {
        if (active) setState({ status: 'anonymous' });
      }
    });
    return () => {
      active = false;
      mounted.current = false;
      request.current?.abort();
      clearTimeout(expiry);
      unsubscribe();
    };
  }, [retry]);

  async function signIn(
    mode: 'login' | 'signup',
    input: Credentials | Signup,
    signal: AbortSignal,
  ) {
    if (mode === 'signup') {
      if (!('firstName' in input)) throw new ApiError(400, 'INVALID_REQUEST');
      await authenticate('signup', input, signal);
      return;
    }
    const result = await authenticate('login', input, signal);
    await adoptSession(result, signal);
  }

  async function finishSignup(
    email: string,
    code: string,
    signal: AbortSignal,
  ) {
    const result = await completeSignup(email, code, signal);
    if ('status' in result || signal.aborted) return false;
    try {
      return await adoptSession(result, signal);
    } catch {
      // The backend already accepted the code. Password login is the recovery path.
      return false;
    }
  }

  async function adoptSession(result: AuthResult, signal: AbortSignal) {
    if (signal.aborted || !mounted.current) return false;
    const client = authClient();
    let failed: boolean;
    try {
      const { error } = await client.auth.setSession({
        access_token: result.session.accessToken,
        refresh_token: result.session.refreshToken,
      });
      failed = Boolean(error);
    } catch {
      failed = true;
    }
    if (signal.aborted || !mounted.current) {
      await logout();
      return false;
    }
    if (failed) {
      forgetStoredSession();
      throw new Error(
        'Your session could not be started. Please try logging in.',
      );
    }
    return true;
  }

  async function logout() {
    if (signingOut.current) return;
    signingOut.current = true;
    ++epoch.current;
    request.current?.abort();
    setState({ status: 'signing-out' });
    let failed = false;
    try {
      const { error } = await authClient().auth.signOut({ scope: 'local' });
      failed = Boolean(error);
    } catch {
      failed = true;
    } finally {
      forgetStoredSession();
      signingOut.current = false;
      if (mounted.current)
        setState({
          status: 'anonymous',
          message: failed
            ? 'Signed out on this browser. The service could not confirm remote sign-out.'
            : undefined,
        });
    }
  }

  return {
    state,
    signIn,
    finishSignup,
    logout,
    expireSession,
    replaceProfile: (
      profile: Profile,
      accessToken: string,
      section: 'details' | 'avatar',
    ) => {
      setState((current) =>
        current.status === 'ready' &&
        current.accessToken === accessToken &&
        current.profile.id === profile.id
          ? {
              ...current,
              profile:
                section === 'avatar'
                  ? { ...current.profile, avatarUrl: profile.avatarUrl }
                  : { ...profile, avatarUrl: current.profile.avatarUrl },
            }
          : current,
      );
    },
    retry: () => {
      ++epoch.current;
      request.current?.abort();
      setState({ status: 'loading' });
      setRetry((value) => value + 1);
    },
  };
}
