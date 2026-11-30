import { useEffect, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { ApiError } from '../api/auth';
import {
  loadFollowStatus,
  updateFollow,
  type FollowTarget,
} from '../api/follows';
import { FormDialog } from './FormDialog';

export function FollowButton({
  id,
  kind,
  name,
  accessToken,
  onUnauthorized,
  currentFollowing,
  onFollowChange,
  compact = false,
}: FollowTarget & {
  name: string;
  accessToken: string;
  onUnauthorized: () => void;
  currentFollowing?: boolean;
  onFollowChange?: (following: boolean) => void;
  compact?: boolean;
}) {
  const [loaded, setFollowing] = useState<boolean | 'error' | 'missing'>();
  const following =
    loaded === 'missing' ? loaded : (currentFollowing ?? loaded);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const statusLoad = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (pending.current || currentFollowing !== undefined) return;
    const controller = new AbortController();
    statusLoad.current = controller;
    void loadFollowStatus({ id, kind }, accessToken, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted && !pending.current) setFollowing(value);
      },
      (failure: unknown) => {
        if (controller.signal.aborted || pending.current) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else
          setFollowing(
            failure instanceof ApiError && failure.status === 404
              ? 'missing'
              : 'error',
          );
      },
    );
    return () => controller.abort();
  }, [accessToken, attempt, currentFollowing, id, kind, onUnauthorized]);

  function closeConfirmation() {
    setConfirm(false);
    setError('');
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function change(next: boolean) {
    if (pending.current || typeof following !== 'boolean' || next === following)
      return;
    const controller = new AbortController();
    const { signal } = controller;
    const target = { id, kind };
    statusLoad.current?.abort();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await updateFollow(target, next, accessToken, signal);
      if (signal.aborted) return;
      setFollowing(next);
      onFollowChange?.(next);
      if (!next) closeConfirmation();
    } catch (failure) {
      if (signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthorized();
        return;
      }
      if (failure instanceof ApiError && failure.status === 404) {
        setConfirm(false);
        setFollowing('missing');
        return;
      }

      // A transport or server failure can still leave the write committed.
      if (
        failure instanceof ApiError &&
        (failure.status === 0 || failure.status >= 500 || failure.status < 300)
      ) {
        try {
          const saved = await loadFollowStatus(target, accessToken, signal);
          if (signal.aborted) return;
          setFollowing(saved);
          onFollowChange?.(saved);
          if (saved === next) {
            if (!next) closeConfirmation();
            return;
          }
        } catch (checkFailure) {
          if (signal.aborted) return;
          if (checkFailure instanceof ApiError && checkFailure.status === 401) {
            onUnauthorized();
            return;
          }
          if (checkFailure instanceof ApiError && checkFailure.status === 404) {
            setConfirm(false);
            setFollowing('missing');
            return;
          }
        }
      }

      setError(
        next
          ? 'Couldn’t confirm that you followed. Try again.'
          : 'Couldn’t confirm that you unfollowed. Try again.',
      );
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  if (following === 'missing') {
    return (
      <p className="dialog-note" role="status">
        This {kind} is no longer available to follow.
      </p>
    );
  }

  if (following === 'error') {
    return (
      <div className="profile-follow">
        <p className="form-error" role="alert">
          Couldn’t load follow status.
        </p>
        <button
          className="button dialog-cancel"
          type="button"
          onClick={() => {
            setFollowing(undefined);
            setAttempt((value) => value + 1);
          }}
        >
          Retry follow status
        </button>
      </div>
    );
  }

  return (
    <div
      className={compact ? 'profile-follow compact-follow' : 'profile-follow'}
    >
      <button
        ref={trigger}
        className={
          compact
            ? 'text-link'
            : `button ${following ? 'dialog-cancel' : 'primary'}`
        }
        type="button"
        disabled={following === undefined || busy}
        aria-busy={following === undefined || busy}
        aria-haspopup={following ? 'dialog' : undefined}
        onClick={() => {
          if (following) {
            setError('');
            setConfirm(true);
          } else {
            void change(true);
          }
        }}
      >
        {following ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
        {following ? 'Following' : 'Follow'}
      </button>
      {error && !confirm && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {confirm && (
        <FormDialog
          title="Unfollow"
          initialFocus={cancel}
          busy={busy}
          onClose={closeConfirmation}
          onSubmit={(event) => {
            event.preventDefault();
            void change(false);
          }}
        >
          <p>
            Unfollow <strong>{name}</strong>?
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="organization-form-actions">
            <button
              className="button dialog-cancel"
              type="button"
              ref={cancel}
              disabled={busy}
              onClick={closeConfirmation}
            >
              Cancel
            </button>
            <button
              className="button post-delete-confirm"
              type="submit"
              disabled={busy}
            >
              {busy ? 'Unfollowing…' : 'Unfollow'}
            </button>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
