import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { Plus } from 'lucide-react';
import { ApiError } from '../api/auth';
import { imageTypes, isUploadImage } from '../api/imageFiles';
import { OpportunityImage } from '../components/OpportunityImage';
import { EventAttendees } from '../components/EventAttendees';
import { InternalRegistration } from '../components/InternalRegistration';
import {
  findMatchingOpportunity,
  listOpportunities,
  opportunityWebUrl,
  publishOpportunity,
  type PublishOpportunityInput,
  type RegistrationType,
} from '../api/opportunities';

const eventTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function localDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const localTime = new Date(
    date.getTime() - date.getTimezoneOffset() * 60_000,
  );
  return localTime.toISOString().slice(0, 16) === value ? date : null;
}

type SectionProps = {
  id: string;
  accessToken: string;
  canPublish: boolean;
  canViewAttendees: boolean;
  onUnauthorized: () => void;
};

export function OrganizationOpportunities({
  id,
  accessToken,
  canPublish,
  canViewAttendees,
  onUnauthorized,
}: SectionProps) {
  const [query, setQuery] = useState({ page: 0 });
  const [result, setResult] = useState<{
    query: typeof query;
    data?: Awaited<ReturnType<typeof listOpportunities>>;
  }>();
  const [formOpen, setFormOpen] = useState(false);
  const [published, setPublished] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void listOpportunities(id, query.page, accessToken, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ query, data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) onUnauthorized();
        else setResult({ query });
      },
    );
    return () => controller.abort();
  }, [id, query, accessToken, onUnauthorized]);

  const current = result?.query === query ? result : undefined;
  const data = current?.data;

  function closeForm() {
    setFormOpen(false);
    requestAnimationFrame(() =>
      (openButton.current ?? heading.current)?.focus(),
    );
  }

  return (
    <section
      className="profile-card organization-wide opportunity-section"
      aria-labelledby="upcoming-opportunities"
    >
      <div className="opportunity-heading">
        <h2 id="upcoming-opportunities" ref={heading} tabIndex={-1}>
          Upcoming opportunities
        </h2>
        {canPublish && !forbidden && (
          <button
            ref={openButton}
            className="button primary"
            onClick={() => {
              setPublished(false);
              setFormOpen(true);
            }}
          >
            <Plus aria-hidden="true" /> Publish opportunity
          </button>
        )}
      </div>
      {published && <p role="status">Opportunity published.</p>}
      {forbidden && (
        <p className="form-error" role="alert">
          You don’t have permission to publish for this organization.
        </p>
      )}
      {!current && <p role="status">Loading opportunities…</p>}
      {current && !data && (
        <>
          <p role="alert">Couldn’t load opportunities.</p>
          <button
            className="button dialog-cancel"
            onClick={() => setQuery({ page: query.page })}
          >
            Try again
          </button>
        </>
      )}
      {data && data.items.length === 0 && (
        <p className="profile-empty">
          {data.page === 0
            ? 'No upcoming opportunities yet.'
            : 'No opportunities on this page.'}
        </p>
      )}
      {data && data.items.length > 0 && (
        <ul className="opportunity-list">
          {data.items.map((item) => {
            const registration = opportunityWebUrl(item.registrationUrl);
            return (
              <li key={item.id}>
                <div className="organization-opportunity-content">
                  <h3>{item.title}</h3>
                  <p className="profile-empty">
                    <time dateTime={item.eventStart}>
                      {eventTime.format(new Date(item.eventStart))}
                    </time>
                    {' – '}
                    <time dateTime={item.eventEnd}>
                      {eventTime.format(new Date(item.eventEnd))}
                    </time>
                  </p>
                  <p>{item.location}</p>
                  <p className="profile-bio">{item.description}</p>
                  {item.registrationType === 'INTERNAL' && (
                    <div className="event-registration-actions">
                      <InternalRegistration
                        key={item.eventStart}
                        eventId={item.id}
                        eventStart={item.eventStart}
                        accessToken={accessToken}
                        onUnauthorized={onUnauthorized}
                      />
                      {canViewAttendees && (
                        <EventAttendees
                          eventId={item.id}
                          eventTitle={item.title}
                          accessToken={accessToken}
                          onUnauthorized={onUnauthorized}
                        />
                      )}
                    </div>
                  )}
                  {registration && (
                    <a
                      className="organization-website"
                      href={registration.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Register on {registration.hostname}
                    </a>
                  )}
                </div>
                <OpportunityImage
                  className="organization-opportunity-image"
                  eventId={item.id}
                  imageUrl={item.imageUrl}
                  accessToken={accessToken}
                />
              </li>
            );
          })}
        </ul>
      )}
      {data && (data.page > 0 || (data.hasNext && data.page < 10000)) && (
        <nav
          className="organization-form-actions"
          aria-label="Opportunity pages"
        >
          <button
            className="button dialog-cancel"
            disabled={data.page === 0}
            onClick={() => setQuery({ page: data.page - 1 })}
          >
            Previous
          </button>
          <span>Page {data.page + 1}</span>
          <button
            className="button dialog-cancel"
            disabled={!data.hasNext || data.page === 10000}
            onClick={() => setQuery({ page: data.page + 1 })}
          >
            Next
          </button>
        </nav>
      )}
      {formOpen && canPublish && (
        <PublishDialog
          id={id}
          accessToken={accessToken}
          onUnauthorized={onUnauthorized}
          onClose={closeForm}
          onForbidden={() => {
            setForbidden(true);
            closeForm();
          }}
          onPublished={() => {
            setPublished(true);
            setQuery({ page: 0 });
            closeForm();
          }}
        />
      )}
    </section>
  );
}

function PublishDialog({
  id,
  accessToken,
  onUnauthorized,
  onClose,
  onForbidden,
  onPublished,
}: Pick<SectionProps, 'id' | 'accessToken' | 'onUnauthorized'> & {
  onClose: () => void;
  onForbidden: () => void;
  onPublished: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [type, setType] = useState<RegistrationType>('INTERNAL');
  const [work, setWork] = useState<'publishing' | 'checking'>();
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState<PublishOpportunityInput>();
  const [checkResult, setCheckResult] = useState('');
  const busy = work !== undefined;
  const [photo, setPhoto] = useState<{ file: File; preview: string }>();
  const [photoError, setPhotoError] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);
  const photoPreview = useRef<HTMLImageElement>(null);
  const photoHint = useId();
  const preview = photo?.preview;

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (!isUploadImage(file)) {
      setPhotoError('Choose a JPEG or PNG image up to 5 MB.');
      return;
    }
    setPhotoError('');
    setPhoto({ file, preview: URL.createObjectURL(file) });
  }

  useEffect(() => {
    dialog.current?.showModal();
    return () => pending.current?.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get('title')).trim();
    const description = String(fields.get('description')).trim();
    const location = String(fields.get('location')).trim();
    const start = localDate(String(fields.get('eventStart')));
    const end = localDate(String(fields.get('eventEnd')));
    const registrationUrl =
      type === 'EXTERNAL' ? String(fields.get('registrationUrl')).trim() : null;
    if (
      !title ||
      !description ||
      !location ||
      [title, location].some((value) => Array.from(value).length > 255)
    ) {
      setError(
        'Enter a title, description and location. Title and location can be up to 255 characters.',
      );
      return;
    }
    if (!start || start.getTime() <= Date.now() || !end || end <= start) {
      setError(
        'Choose a future start time and an end time after it in your local time zone.',
      );
      return;
    }
    if (type === 'EXTERNAL' && !opportunityWebUrl(registrationUrl)) {
      setError('Enter an HTTP or HTTPS registration URL.');
      return;
    }

    const draft: PublishOpportunityInput = {
      title,
      description,
      location,
      eventStart: start.toISOString(),
      eventEnd: end.toISOString(),
      imageUrl: null,
      registrationType: type,
      registrationUrl,
    };
    const controller = new AbortController();
    pending.current = controller;
    setWork('publishing');
    setError('');
    setPhotoError('');
    setUnconfirmed(undefined);
    setCheckResult('');
    try {
      await publishOpportunity(
        id,
        draft,
        accessToken,
        controller.signal,
        photo && { file: photo.file, preview: photoPreview.current },
      );
      if (!controller.signal.aborted) onPublished();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 401)
        onUnauthorized();
      else if (failure instanceof ApiError && failure.status === 403)
        onForbidden();
      else if (
        failure instanceof ApiError &&
        failure.code === 'EVENT_START_NOT_FUTURE'
      ) {
        setError(
          'The start time must be in the future. Choose a later start time.',
        );
      } else if (
        failure instanceof ApiError &&
        failure.code === 'INVALID_REGISTRATION'
      ) {
        setError('Check the registration type and registration URL.');
      } else if (
        photo &&
        failure instanceof ApiError &&
        failure.code === 'STORAGE_UNAVAILABLE'
      ) {
        setPhotoError(
          'Photo upload is temporarily unavailable. Try again or remove the photo to publish.',
        );
      } else if (
        photo &&
        failure instanceof ApiError &&
        ['INVALID_IMAGE', 'OPPORTUNITY_PHOTO_PREPARATION_FAILED'].includes(
          failure.code,
        )
      ) {
        setPhotoError(
          'This photo couldn’t be processed. Choose another JPEG or PNG, or remove the photo to publish.',
        );
      } else if (
        photo &&
        failure instanceof ApiError &&
        failure.status === 413
      ) {
        setPhotoError(
          'The upload is too large. Try a smaller photo or shorten the description.',
        );
      } else if (
        photo &&
        failure instanceof ApiError &&
        failure.status === 415
      ) {
        setPhotoError(
          'This server doesn’t support opportunity photo uploads yet. You can remove the photo and publish, or try again after the server is updated.',
        );
      } else if (failure instanceof ApiError && failure.status === 400) {
        setError('Check the opportunity details and try again.');
      } else if (
        failure instanceof ApiError &&
        (failure.status === 404 || failure.status === 429)
      ) {
        setError(
          failure.status === 404
            ? 'This organization could not be found.'
            : failure.message,
        );
      } else {
        setUnconfirmed(draft);
        setError(
          'We couldn’t tell whether the opportunity was published. Your draft is still here. Check for a matching opportunity before retrying to avoid a duplicate.',
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setWork(undefined);
    }
  }

  async function checkPublication() {
    if (pending.current || !unconfirmed) return;
    const controller = new AbortController();
    pending.current = controller;
    setWork('checking');
    setCheckResult('');
    try {
      const match = await findMatchingOpportunity(
        id,
        unconfirmed,
        accessToken,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setError('');
      setCheckResult(
        match
          ? 'A matching opportunity is already listed. Publishing again may create a duplicate.'
          : 'No matching opportunity is currently listed. You can try publishing again.',
      );
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 401)
        onUnauthorized();
      else
        setCheckResult(
          'Couldn’t check the opportunity list. Your draft is still here.',
        );
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setWork(undefined);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="preview-dialog publish-opportunity-dialog"
      aria-labelledby="publish-opportunity-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      <h2 id="publish-opportunity-title">Publish opportunity</h2>
      <form onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy}>
          <label>
            Title
            <input name="title" required />
          </label>
          <label>
            Description
            <textarea name="description" rows={3} required />
          </label>
          <label>
            Location
            <input name="location" required />
          </label>
          <div className="opportunity-dates">
            <label>
              Start date and time
              <input
                name="eventStart"
                type="datetime-local"
                aria-describedby="opportunity-time-zone"
                required
              />
            </label>
            <label>
              End date and time
              <input
                name="eventEnd"
                type="datetime-local"
                aria-describedby="opportunity-time-zone"
                required
              />
            </label>
          </div>
          <p className="dialog-note" id="opportunity-time-zone">
            Times are in your local time zone (
            {eventTime.resolvedOptions().timeZone}).
          </p>
          <fieldset>
            <legend>Registration type</legend>
            <div className="account-switch registration-switch">
              <label>
                <input
                  type="radio"
                  name="registrationType"
                  checked={type === 'INTERNAL'}
                  onChange={() => setType('INTERNAL')}
                />
                Internal
              </label>
              <label>
                <input
                  type="radio"
                  name="registrationType"
                  checked={type === 'EXTERNAL'}
                  onChange={() => setType('EXTERNAL')}
                />
                External
              </label>
            </div>
          </fieldset>
          {type === 'EXTERNAL' && (
            <label>
              Registration URL
              <input name="registrationUrl" type="url" required />
            </label>
          )}
          <label className="composer-image-field">
            {photo ? 'Replace photo' : 'Add photo (optional)'}
            <input
              ref={photoInput}
              type="file"
              accept={imageTypes.join(',')}
              aria-describedby={photoHint}
              onChange={choosePhoto}
            />
          </label>
          <p className="composer-image-hint" id={photoHint}>
            One JPEG or PNG image, up to 5 MB.
          </p>
          {photo && (
            <div className="composer-image-preview">
              <img
                ref={photoPreview}
                src={photo.preview}
                alt="Selected event photo preview"
              />
              <button
                className="button dialog-cancel"
                type="button"
                onClick={() => {
                  setPhoto(undefined);
                  setPhotoError('');
                  photoInput.current?.focus();
                }}
              >
                Remove photo
              </button>
            </div>
          )}
          {photoError && (
            <p className="form-error" role="alert">
              {photoError}
            </p>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {checkResult && (
          <p className="dialog-note" role="status">
            {checkResult}
          </p>
        )}
        <div className="organization-form-actions">
          <button
            type="button"
            className="button dialog-cancel"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          {unconfirmed && (
            <button
              type="button"
              className="button dialog-cancel"
              disabled={busy}
              onClick={() => void checkPublication()}
            >
              {work === 'checking' ? 'Checking…' : 'Check for publication'}
            </button>
          )}
          <button type="submit" className="button primary" disabled={busy}>
            {work === 'publishing' ? 'Publishing…' : 'Publish opportunity'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
