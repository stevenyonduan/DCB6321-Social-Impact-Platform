import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/auth';
import {
  lastHoursPage,
  listMyHours,
  type HourClaim,
  type HourClaimStatus,
} from '../api/hours';
import { HourClaimDetails } from '../components/HourClaimDetails';
import { HourClaimDialog } from '../components/HourClaimDialog';
import { PageLink } from '../components/PageLink';

const statusLabel: Record<HourClaimStatus, string> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  DENIED: 'Denied',
};

export function MyHours({
  accessToken,
  onUnauthorized,
}: {
  accessToken: string;
  onUnauthorized: () => void;
}) {
  const [request, setRequest] = useState({ page: 0 });
  const [result, setResult] = useState<{
    request: { page: number };
    data?: Awaited<ReturnType<typeof listMyHours>>;
  }>();
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = result?.request === request ? result : undefined;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void listMyHours(request.page, accessToken, signal).then(
      (data) => {
        if (!signal.aborted) setResult({ request, data });
      },
      (failure: unknown) => {
        if (signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else setResult({ request });
      },
    );
    return () => controller.abort();
  }, [accessToken, onUnauthorized, request]);

  function closeForm() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  return (
    <>
      <div className="home-welcome">
        <div className="content-width welcome-inner my-events-heading">
          <h1>My Hours</h1>
          <div className="hours-page-actions">
            <PageLink className="button dialog-cancel" page="events">
              My Events
            </PageLink>
            <button
              className="button primary"
              type="button"
              ref={trigger}
              onClick={() => {
                setSubmitted(false);
                setOpen(true);
              }}
            >
              Log hours
            </button>
          </div>
        </div>
      </div>
      <section
        className="content-width my-events-content"
        aria-label="Hour claim history"
      >
        {submitted && (
          <p className="events-notice" role="status">
            Hours submitted for review.
          </p>
        )}
        {!current ? (
          <p role="status">Loading your hours…</p>
        ) : !data ? (
          <div className="profile-card events-load-error">
            <p role="alert">Couldn’t load your hours.</p>
            <button
              className="button dialog-cancel"
              type="button"
              onClick={() => setRequest({ page: request.page })}
            >
              Try again
            </button>
          </div>
        ) : data.items.length ? (
          <ul className="hours-history">
            {data.items.map((claim) => (
              <HourHistoryItem key={claim.id} claim={claim} />
            ))}
          </ul>
        ) : (
          <p className="profile-empty">
            {request.page === 0
              ? 'No hours logged yet.'
              : 'No more hour claims.'}
          </p>
        )}
        {data &&
          (request.page > 0 ||
            (data.hasNext && request.page < lastHoursPage)) && (
            <nav className="hours-page-actions" aria-label="Hour history pages">
              <button
                className="button dialog-cancel"
                type="button"
                disabled={request.page === 0}
                onClick={() => setRequest({ page: request.page - 1 })}
              >
                Previous
              </button>
              <button
                className="button dialog-cancel"
                type="button"
                disabled={!data.hasNext || request.page >= lastHoursPage}
                onClick={() => setRequest({ page: request.page + 1 })}
              >
                Next
              </button>
            </nav>
          )}
      </section>
      {open && (
        <HourClaimDialog
          accessToken={accessToken}
          onUnauthorized={onUnauthorized}
          onClose={closeForm}
          onSubmitted={() => {
            setSubmitted(true);
            setRequest({ page: 0 });
            closeForm();
          }}
        />
      )}
    </>
  );
}

function HourHistoryItem({ claim }: { claim: HourClaim }) {
  return (
    <li className="profile-card hour-history-item">
      <div className="hour-history-heading">
        <div>
          <h2>{claim.organizationName}</h2>
          {claim.eventTitle && <p>{claim.eventTitle}</p>}
        </div>
        <span className="hour-status" data-status={claim.status}>
          {statusLabel[claim.status]}
        </span>
      </div>
      <HourClaimDetails claim={claim} />
    </li>
  );
}
