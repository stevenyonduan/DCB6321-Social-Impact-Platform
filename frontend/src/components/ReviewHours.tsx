import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { ApiError } from '../api/auth';
import {
  decideHourClaim,
  lastHoursPage,
  listPendingHourClaims,
  type HourDecision,
  type ReviewHourClaim,
} from '../api/hours';
import { memberName } from '../api/members';
import { FormDialog } from './FormDialog';
import { HourClaimDetails } from './HourClaimDetails';

type QueueProps = {
  organizationId: string;
  accessToken: string;
  onUnauthorized: () => void;
};

export function ReviewHours(props: QueueProps) {
  const [open, setOpen] = useState(false);
  const [hasPending, setHasPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  const { organizationId, accessToken, onUnauthorized } = props;

  useEffect(() => {
    if (open) return;
    let active: AbortController | undefined;
    function checkQueue() {
      active?.abort();
      active = new AbortController();
      const { signal } = active;
      void listPendingHourClaims(
        organizationId,
        0,
        accessToken,
        signal,
        1,
      ).then(
        ({ items }) => {
          if (!signal.aborted) setHasPending(items.length > 0);
        },
        (failure: unknown) => {
          if (signal.aborted || !(failure instanceof ApiError)) return;
          if (failure.status === 401) onUnauthorized();
          if (failure.status === 403) setHasPending(false);
        },
      );
    }
    checkQueue();
    window.addEventListener('focus', checkQueue);
    return () => {
      active?.abort();
      window.removeEventListener('focus', checkQueue);
    };
  }, [accessToken, onUnauthorized, open, organizationId]);

  return (
    <>
      <button
        className="button dialog-cancel review-hours-trigger"
        type="button"
        data-pending={hasPending || undefined}
        aria-description={hasPending ? 'Pending hour claims' : undefined}
        ref={trigger}
        onClick={() => setOpen(true)}
      >
        <ClipboardCheck aria-hidden="true" /> Review hours
      </button>
      {open && (
        <HoursReviewDialog
          {...props}
          onPendingChange={setHasPending}
          onClose={() => {
            setOpen(false);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        />
      )}
    </>
  );
}

type QueueRequest = { page: number };
type QueueData = Awaited<ReturnType<typeof listPendingHourClaims>>;
type QueueResult = {
  request: QueueRequest;
  data?: QueueData;
  failed?: boolean;
};

function volunteerName(claim: ReviewHourClaim) {
  return (
    memberName({
      firstName: claim.volunteerFirstName,
      lastName: claim.volunteerLastName,
    }) || 'Volunteer'
  );
}

function HoursReviewDialog({
  organizationId,
  accessToken,
  onUnauthorized,
  onClose,
  onPendingChange,
}: QueueProps & {
  onClose: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [request, setRequest] = useState<QueueRequest>({ page: 0 });
  const [result, setResult] = useState<QueueResult>();
  const [selected, setSelected] = useState<{
    claim: ReviewHourClaim;
    decision: HourDecision;
  }>();
  const [busy, setBusy] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [notice, setNotice] = useState('');
  const [decisionError, setDecisionError] = useState('');
  const done = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const current = result?.request === request;
  const data = result?.request.page === request.page ? result.data : undefined;
  const ready = current && !result.failed && !forbidden;

  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (selected) cancel.current?.focus();
  }, [selected]);

  useEffect(() => {
    if (forbidden) return;
    const controller = new AbortController();
    const { signal } = controller;
    void listPendingHourClaims(
      organizationId,
      request.page,
      accessToken,
      signal,
    ).then(
      (data) => {
        if (signal.aborted) return;
        setResult({ request, data });
        if (request.page === 0 || data.items.length > 0)
          onPendingChange(data.items.length > 0);
      },
      (failure: unknown) => {
        if (signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else if (failure instanceof ApiError && failure.status === 403) {
          setResult(undefined);
          setForbidden(true);
          onPendingChange(false);
        } else {
          setResult((previous) => ({
            request,
            data:
              previous?.request.page === request.page
                ? previous.data
                : undefined,
            failed: true,
          }));
        }
      },
    );
    return () => controller.abort();
  }, [
    accessToken,
    forbidden,
    onPendingChange,
    onUnauthorized,
    organizationId,
    request,
  ]);

  function cancelDecision() {
    setSelected(undefined);
    setDecisionError('');
    requestAnimationFrame(() =>
      (action.current?.isConnected ? action.current : done.current)?.focus(),
    );
  }

  function refreshAfterDecision(id?: string) {
    setSelected(undefined);
    if (id)
      setResult((previous) =>
        previous?.data
          ? {
              ...previous,
              data: {
                ...previous.data,
                items: previous.data.items.filter((claim) => claim.id !== id),
              },
            }
          : previous,
      );
    setRequest({ page: id ? 0 : request.page });
    requestAnimationFrame(() => done.current?.focus());
  }

  async function confirmDecision() {
    if (!selected || pending.current || !ready) return;
    const { claim, decision } = selected;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    setDecisionError('');
    try {
      await decideHourClaim(
        organizationId,
        claim.id,
        decision,
        accessToken,
        signal,
      );
      if (signal.aborted) return;
      setNotice(
        decision === 'APPROVED' ? 'Hours approved.' : 'Hours declined.',
      );
      refreshAfterDecision(claim.id);
    } catch (failure) {
      if (signal.aborted) return;
      const error = failure instanceof ApiError ? failure : undefined;
      if (error?.status === 401) {
        onUnauthorized();
      } else if (error?.code === 'SELF_REVIEW_FORBIDDEN') {
        setDecisionError('You can’t review your own claim.');
        refreshAfterDecision();
      } else if (error?.status === 403) {
        setSelected(undefined);
        setResult(undefined);
        setForbidden(true);
        onPendingChange(false);
        requestAnimationFrame(() => done.current?.focus());
      } else if (error?.status === 409 || error?.status === 404) {
        setDecisionError(
          error.status === 409
            ? 'This claim was already reviewed.'
            : 'This claim is no longer available.',
        );
        refreshAfterDecision(claim.id);
      } else if (
        !error ||
        !error.status ||
        error.status >= 500 ||
        error.code === 'INVALID_RESPONSE'
      ) {
        setDecisionError(
          'Couldn’t confirm the decision. Check the refreshed queue before trying again.',
        );
        refreshAfterDecision();
      } else {
        setDecisionError(
          'Couldn’t save the decision. The claim is still in the queue.',
        );
      }
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  function startDecision(
    claim: ReviewHourClaim,
    decision: HourDecision,
    button: HTMLButtonElement,
  ) {
    if (!ready || !claim.canReview) return;
    action.current = button;
    setNotice('');
    setDecisionError('');
    setSelected({ claim, decision });
  }

  const actionLabel = selected?.decision === 'APPROVED' ? 'Approve' : 'Decline';

  return (
    <FormDialog
      title="Review hours"
      initialFocus={done}
      busy={busy}
      className="hours-review-dialog"
      onClose={() => {
        if (pending.current) return;
        if (selected) cancelDecision();
        else onClose();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void confirmDecision();
      }}
    >
      {notice && (
        <p className="events-notice" role="status">
          {notice}
        </p>
      )}
      {decisionError && (
        <p className="form-error" role="alert">
          {decisionError}
        </p>
      )}
      {forbidden ? (
        <p className="form-error" role="alert">
          You no longer have permission to review hours for this organization.
        </p>
      ) : (
        <>
          {!current && <p role="status">Loading pending claims…</p>}
          {current && result.failed && (
            <div className="hours-review-load-error">
              <p className="form-error" role="alert">
                Couldn’t load pending claims.
              </p>
              <button
                className="button dialog-cancel"
                type="button"
                onClick={() => setRequest({ page: request.page })}
              >
                Try again
              </button>
            </div>
          )}
          {ready && !data?.items.length && (
            <p className="profile-empty">
              No pending claims{request.page > 0 ? ' on this page' : ''}.
            </p>
          )}
          {!!data?.items.length && (
            <ul className="hours-history" aria-label="Pending hour claims">
              {data.items.map((claim) => {
                const name = volunteerName(claim);
                return (
                  <li className="profile-card hour-history-item" key={claim.id}>
                    <div className="hour-history-heading">
                      <div>
                        <h3>{name}</h3>
                        {claim.eventTitle && <p>{claim.eventTitle}</p>}
                      </div>
                    </div>
                    <HourClaimDetails claim={claim} />
                    <div className="hours-page-actions">
                      <button
                        className="button primary"
                        type="button"
                        aria-label={`Approve hours for ${name}`}
                        disabled={
                          !ready || !claim.canReview || Boolean(selected)
                        }
                        onClick={(event) =>
                          startDecision(claim, 'APPROVED', event.currentTarget)
                        }
                      >
                        Approve
                      </button>
                      <button
                        className="button dialog-cancel"
                        type="button"
                        aria-label={`Decline hours for ${name}`}
                        disabled={
                          !ready || !claim.canReview || Boolean(selected)
                        }
                        onClick={(event) =>
                          startDecision(claim, 'DENIED', event.currentTarget)
                        }
                      >
                        Decline
                      </button>
                    </div>
                    {!claim.canReview && (
                      <p className="hour-history-dates">
                        Another owner or admin must review this claim.
                      </p>
                    )}
                    {selected?.claim.id === claim.id && (
                      <div className="hours-review-confirm">
                        <p>
                          {actionLabel} the claim from <strong>{name}</strong>?
                          This decision is final.
                        </p>
                        <div className="hours-page-actions">
                          <button
                            className="button dialog-cancel"
                            type="button"
                            ref={cancel}
                            disabled={busy}
                            onClick={cancelDecision}
                          >
                            Cancel
                          </button>
                          <button
                            className={
                              selected.decision === 'APPROVED'
                                ? 'button primary'
                                : 'button dialog-cancel hours-review-decline'
                            }
                            type="submit"
                            disabled={busy || !ready}
                          >
                            {busy
                              ? 'Saving…'
                              : `Confirm ${actionLabel.toLowerCase()}`}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {ready &&
            (request.page > 0 ||
              (data?.hasNext && request.page < lastHoursPage)) && (
              <nav
                className="hours-page-actions"
                aria-label="Pending claim pages"
              >
                <button
                  className="button dialog-cancel"
                  type="button"
                  disabled={Boolean(selected) || request.page === 0}
                  onClick={() => setRequest({ page: request.page - 1 })}
                >
                  Previous
                </button>
                <button
                  className="button dialog-cancel"
                  type="button"
                  disabled={
                    Boolean(selected) ||
                    !data?.hasNext ||
                    request.page >= lastHoursPage
                  }
                  onClick={() => setRequest({ page: request.page + 1 })}
                >
                  Next
                </button>
              </nav>
            )}
        </>
      )}
      <div className="organization-form-actions">
        <button
          className="button dialog-cancel"
          type="button"
          ref={done}
          disabled={busy || Boolean(selected)}
          onClick={onClose}
        >
          Done
        </button>
      </div>
    </FormDialog>
  );
}
