import type { HourClaim } from '../api/hours';

const workDateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeZone: 'UTC',
});
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
const hoursFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});

export function HourClaimDetails({ claim }: { claim: HourClaim }) {
  return (
    <>
      <p className="my-event-meta">
        <time dateTime={claim.workDate}>
          {workDateFormat.format(new Date(claim.workDate))}
        </time>
        {' · '}
        <span>
          {hoursFormat.format(claim.hours)}{' '}
          {claim.hours === 1 ? 'hour' : 'hours'}
        </span>
      </p>
      <p className="hour-evidence">{claim.description}</p>
      <p className="hour-history-dates">
        Submitted{' '}
        <time dateTime={claim.submittedAt}>
          {dateTimeFormat.format(new Date(claim.submittedAt))}
        </time>
        {claim.decidedAt && (
          <>
            {' '}
            · Decided{' '}
            <time dateTime={claim.decidedAt}>
              {dateTimeFormat.format(new Date(claim.decidedAt))}
            </time>
          </>
        )}
      </p>
    </>
  );
}
