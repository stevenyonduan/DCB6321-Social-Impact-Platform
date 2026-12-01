import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api/auth';
import { submitHourClaim } from '../api/hours';
import {
  organizationRequest,
  type OrganizationProfile,
} from '../api/organizations';
import type { MyRegistration } from '../api/registrations';
import { FormDialog } from './FormDialog';
import { HourOrganizationPicker } from './HourOrganizationPicker';

const fieldErrors: Record<string, string> = {
  INVALID_HOURS:
    'Enter between 0.01 and 24 hours with up to two decimal places.',
  INVALID_WORK_DATE: 'Choose a valid work date on or before today (UTC).',
  INVALID_DESCRIPTION:
    'Enter a description of what you did using up to 2,000 characters.',
  INVALID_EVENT: 'Choose a date covered by this completed event (UTC).',
  ORGANIZATION_NOT_FOUND: 'That organization is no longer available.',
  EVENT_NOT_FOUND:
    'That event is no longer available. You can log standalone hours from My Hours.',
};

function utcDay(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function lastEventDay(end: string) {
  const timestamp = Date.parse(end);
  // The backend uses an exclusive end, including precision below one millisecond.
  const hasSubMillisecondTime =
    /\.\d{3}\d*[1-9][0-9]*(?:Z|[+-]\d{2}:\d{2})$/i.test(end);
  return utcDay(hasSubMillisecondTime ? timestamp : timestamp - 1);
}

export function HourClaimDialog({
  event,
  accessToken,
  onUnauthorized,
  onClose,
  onSubmitted,
}: {
  event?: MyRegistration;
  accessToken: string;
  onUnauthorized: () => void;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [organization, setOrganization] = useState<OrganizationProfile>();
  const [linkedOrganization, setLinkedOrganization] = useState<
    OrganizationProfile | 'error'
  >();
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [today, setToday] = useState(() => utcDay(Date.now()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const organizationInput = useRef<HTMLInputElement>(null);
  const workDateInput = useRef<HTMLInputElement>(null);
  const linkedId = event?.organizationId;
  const firstDay = event ? utcDay(Date.parse(event.eventStart)) : undefined;
  const maxDay = event ? lastEventDay(event.eventEnd) : today;
  const loadingLinkedOrganization = Boolean(
    event && (!linkedOrganization || linkedOrganization === 'error'),
  );

  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (event) return;
    const nextDay = Date.parse(today) + 86_400_000;
    const timer = window.setTimeout(
      () => setToday(utcDay(Date.now())),
      Math.max(1, nextDay - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [event, today]);

  useEffect(() => {
    if (!linkedId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void organizationRequest(linkedId, accessToken, signal).then(
      (profile) => {
        if (!signal.aborted) setLinkedOrganization(profile);
      },
      (failure: unknown) => {
        if (signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else setLinkedOrganization('error');
      },
    );
    return () => controller.abort();
  }, [accessToken, linkedId, lookupAttempt, onUnauthorized]);

  async function submit(action: FormEvent<HTMLFormElement>) {
    action.preventDefault();
    if (pending.current || uncertain || loadingLinkedOrganization) return;
    const organizationId = linkedId ?? organization?.id;
    const form = new FormData(action.currentTarget);
    const workDate = String(form.get('workDate') ?? '');
    const duration = String(form.get('hours') ?? '').trim();
    const hours = Number(duration);
    const description = String(form.get('description') ?? '').trim();
    if (!organizationId)
      return setError('Select the organization you volunteered with.');
    if (!workDate || workDate > maxDay || (firstDay && workDate < firstDay))
      return setError(
        firstDay ? fieldErrors.INVALID_EVENT : fieldErrors.INVALID_WORK_DATE,
      );
    if (
      !/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(duration) ||
      hours < 0.01 ||
      hours > 24
    )
      return setError(fieldErrors.INVALID_HOURS);
    if (!description || Array.from(description).length > 2000)
      return setError(fieldErrors.INVALID_DESCRIPTION);

    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      await submitHourClaim(
        {
          organizationId,
          eventId: event?.eventId,
          workDate,
          hours,
          description,
        },
        accessToken,
        signal,
      );
      if (!signal.aborted) onSubmitted();
    } catch (failure) {
      if (signal.aborted) return;
      if (failure instanceof ApiError) {
        if (failure.status === 401) {
          onUnauthorized();
          return;
        }
        if (Object.hasOwn(fieldErrors, failure.code)) {
          setError(fieldErrors[failure.code]);
          return;
        }
        if (failure.status >= 400 && failure.status < 500) {
          setError('Couldn’t submit hours. Review the form and try again.');
          return;
        }
      }
      setUncertain(true);
      setError(
        'Couldn’t confirm submission. Check My Hours before submitting again.',
      );
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <FormDialog
      title="Log hours"
      initialFocus={event ? workDateInput : organizationInput}
      className="hour-claim-dialog"
      busy={busy}
      onClose={() => {
        if (!pending.current) onClose();
      }}
      onSubmit={(action) => void submit(action)}
    >
      {event ? (
        <div className="hour-linked-event">
          <p>
            <strong>{event.title}</strong>
          </p>
          {linkedOrganization === 'error' ? (
            <>
              <p className="form-error" role="alert">
                Couldn’t load the organization name.
              </p>
              <button
                className="text-link"
                type="button"
                onClick={() => {
                  setLinkedOrganization(undefined);
                  setLookupAttempt(lookupAttempt + 1);
                }}
              >
                Try again
              </button>
            </>
          ) : linkedOrganization ? (
            <p>{linkedOrganization.name}</p>
          ) : (
            <p role="status">Loading organization…</p>
          )}
        </div>
      ) : (
        <HourOrganizationPicker
          accessToken={accessToken}
          onUnauthorized={onUnauthorized}
          chosen={organization}
          onChoose={(item) => {
            setOrganization(item);
            setError('');
            if (item) workDateInput.current?.focus();
          }}
          inputRef={organizationInput}
          disabled={busy}
        />
      )}
      <fieldset disabled={busy}>
        <label>
          Work date (UTC)
          <input
            ref={workDateInput}
            type="date"
            name="workDate"
            defaultValue={firstDay}
            min={firstDay ?? '0001-01-01'}
            max={maxDay}
            required
          />
        </label>
        <label>
          Hours
          <input
            name="hours"
            type="text"
            inputMode="decimal"
            placeholder="e.g. 2.5"
            required
          />
        </label>
        <label>
          What did you do?
          <textarea name="description" rows={3} required />
        </label>
      </fieldset>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="organization-form-actions">
        <button
          className="button dialog-cancel"
          type="button"
          disabled={busy}
          onClick={onClose}
        >
          {uncertain ? 'Close' : 'Cancel'}
        </button>
        <button
          className="button primary"
          type="submit"
          disabled={busy || uncertain || loadingLinkedOrganization}
        >
          {busy ? 'Submitting…' : 'Submit hours'}
        </button>
      </div>
    </FormDialog>
  );
}
