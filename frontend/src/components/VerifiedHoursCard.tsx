import { useEffect, useId, useState } from 'react';
import { ApiError } from '../api/auth';
import {
  loadOrganizationHours,
  loadVolunteerHours,
  type VerifiedHoursTotal,
  type VolunteerHoursSummary,
} from '../api/hours';
import { isOrganizationPage } from '../navigation';
import { PageLink } from './PageLink';

const hoursFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});

export function VerifiedHoursCard({
  id,
  kind,
  own = false,
  accessToken,
  onUnauthorized,
}: {
  id: string;
  kind: 'member' | 'organization';
  own?: boolean;
  accessToken: string;
  onUnauthorized: () => void;
}) {
  const heading = useId();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    id: string;
    kind: typeof kind;
    attempt: number;
    summary?: VerifiedHoursTotal | VolunteerHoursSummary;
  }>();
  const current =
    result?.id === id && result.kind === kind && result.attempt === attempt
      ? result
      : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = kind === 'member' ? loadVolunteerHours : loadOrganizationHours;
    void load(id, accessToken, signal).then(
      (summary) => {
        if (!signal.aborted) setResult({ id, kind, attempt, summary });
      },
      (failure: unknown) => {
        if (signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else setResult({ id, kind, attempt });
      },
    );
    return () => controller.abort();
  }, [accessToken, attempt, id, kind, onUnauthorized]);

  const summary = current?.summary;
  const breakdown =
    summary && 'organizations' in summary ? summary.organizations : [];

  return (
    <section
      className="profile-card verified-hours-card"
      aria-labelledby={heading}
    >
      <h2 id={heading}>
        {kind === 'member' ? 'Volunteer hours' : 'Verified volunteer hours'}
      </h2>
      {!current ? (
        <p className="profile-empty" role="status">
          Loading verified hours…
        </p>
      ) : !summary ? (
        <>
          <p className="form-error" role="alert">
            Couldn’t load verified hours.
          </p>
          <button
            className="button dialog-cancel"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </>
      ) : (
        <>
          <p className="verified-hours-total">
            <strong>{hoursFormat.format(summary.totalHours)}</strong>{' '}
            {kind === 'member' ? 'verified ' : ''}
            {summary.totalHours === 1 ? 'hour' : 'hours'}
          </p>
          {!!breakdown.length && (
            <details>
              <summary>See breakdown</summary>
              <dl className="verified-hours-breakdown">
                {breakdown.map(
                  ({ organizationId, organizationName, hours }) => {
                    const page = `organizations/${organizationId}`;
                    return (
                      <div key={organizationId}>
                        <dt>
                          {isOrganizationPage(page) ? (
                            <PageLink className="text-link" page={page}>
                              {organizationName}
                            </PageLink>
                          ) : (
                            organizationName
                          )}
                        </dt>
                        <dd>{hoursFormat.format(hours)} h</dd>
                      </div>
                    );
                  },
                )}
              </dl>
            </details>
          )}
        </>
      )}
      {own && (
        <PageLink className="text-link" page="events/hours">
          My Hours
        </PageLink>
      )}
    </section>
  );
}
