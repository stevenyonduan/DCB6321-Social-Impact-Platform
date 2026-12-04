import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { ArrowUpRight, CircleCheck, Pencil } from 'lucide-react';
import { ApiError, type Profile } from '../api/auth';
import {
  canEditOrganization,
  organizationRequest,
  type OrganizationProfile,
} from '../api/organizations';
import { ReviewHours } from '../components/ReviewHours';
import { FollowButton } from '../components/FollowButton';
import {
  InterestPicker,
  ProfileInterestTags,
} from '../components/ProfileInterests';
import { useProfileInterests } from '../components/useProfileInterests';
import { EditOrganizationAdmins } from './EditOrganizationAdmins';
import { OrganizationOpportunities } from './OrganizationOpportunities';

import { VerifiedHoursCard } from '../components/VerifiedHoursCard';

const monthAndYear = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function websiteUrl(value: string | null) {
  if (!value || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
      ? url
      : null;
  } catch {
    return null;
  }
}

type Draft = { name: string; description: string; website: string };

export function OrganizationPage({
  id,
  account,
  accessToken,
  onUnauthorized,
}: {
  id: string;
  account: Profile;
  accessToken: string;
  onUnauthorized: () => void;
}) {
  const [organization, setOrganization] = useState<OrganizationProfile>();
  const [loadError, setLoadError] = useState<{
    message: string;
    retry: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const [denied, setDenied] = useState(false);
  const [saving, setSaving] = useState(false);
  const pendingSave = useRef<AbortController | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const canManage = canEditOrganization(account, id);
  const canEdit = canManage && !denied;
  const denyEditing = useCallback((message: string) => {
    setDenied(true);
    setDraft(undefined);
    setSaveError(message);
    requestAnimationFrame(() => feedback.current?.focus());
  }, []);
  const interests = useProfileInterests({
    organizationId: id,
    editing: canEdit && draft !== undefined,
    enabled: organization !== undefined,
    accessToken,
    onUnauthorized,
  });

  useEffect(() => {
    const controller = new AbortController();
    void organizationRequest(id, accessToken, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setOrganization(value);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          onUnauthorized();
          return;
        }
        if (error instanceof ApiError && error.status === 404) {
          setLoadError({ message: 'Organization not found.', retry: false });
        } else {
          setLoadError({
            message: 'The organization profile could not be loaded.',
            retry: true,
          });
        }
      },
    );
    return () => {
      controller.abort();
      pendingSave.current?.abort();
    };
  }, [id, accessToken, attempt, onUnauthorized]);

  if (!organization) {
    return (
      <section className="content-width organization-status">
        <h1>Organization profile</h1>
        {loadError ? (
          <>
            <p role="alert">{loadError.message}</p>
            {loadError.retry && (
              <button
                className="button primary"
                onClick={() => {
                  setLoadError(undefined);
                  setAttempt(attempt + 1);
                }}
              >
                Try again
              </button>
            )}
          </>
        ) : (
          <p role="status">Loading organization profile…</p>
        )}
      </section>
    );
  }

  const profile = organization;
  const canEditAdmins =
    account.organizationId === id && account.organizationRole === 'OWNER';
  const website = websiteUrl(profile.website);

  function closeEditor() {
    interests.close();
    setDraft(undefined);
    setSaveError('');
    requestAnimationFrame(() => editButton.current?.focus());
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !canEdit || pendingSave.current) return;
    if (!draft.name.trim() || Array.from(draft.name).length > 255) {
      setSaveError('Enter an organization name of 1 to 255 characters.');
      return;
    }
    if (
      draft.website &&
      (!websiteUrl(draft.website) || Array.from(draft.website).length > 255)
    ) {
      setSaveError(
        'Enter an absolute HTTP or HTTPS website URL of up to 255 characters, or leave it blank.',
      );
      return;
    }
    const patch = {
      ...(draft.name !== profile.name && { name: draft.name }),
      ...(draft.description !== (profile.description ?? '') && {
        description: draft.description || null,
      }),
      ...(draft.website !== (profile.website ?? '') && {
        website: draft.website || null,
      }),
    };
    const detailsChanged = Object.keys(patch).length > 0;
    if (!detailsChanged && !interests.changed) {
      closeEditor();
      return;
    }
    const controller = new AbortController();
    pendingSave.current = controller;
    setSaving(true);
    setSaveError('');
    let detailsSaved = false;
    let savingInterests = false;
    try {
      if (detailsChanged) {
        const updated = await organizationRequest(
          id,
          accessToken,
          controller.signal,
          patch,
        );
        if (controller.signal.aborted) return;
        setOrganization(updated);
        setDraft({
          name: updated.name,
          description: updated.description ?? '',
          website: updated.website ?? '',
        });
        detailsSaved = true;
      }
      if (interests.changed) {
        savingInterests = true;
        await interests.save(controller.signal);
        if (controller.signal.aborted) return;
      }
      setSaved(true);
      closeEditor();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        onUnauthorized();
      } else if (error instanceof ApiError && error.status === 403) {
        interests.close();
        denyEditing(
          detailsSaved
            ? 'Organization details saved. You no longer have permission to save its interests.'
            : 'Changes were not saved. You do not have permission to edit this organization.',
        );
      } else if (savingInterests) {
        setSaveError(
          detailsSaved
            ? 'Organization details saved. Interests could not be saved. Try again.'
            : 'Interests could not be saved. Try again.',
        );
      } else {
        setSaveError(
          error instanceof ApiError && error.status === 400
            ? 'The organization details were rejected. Check the fields and try again.'
            : 'The save could not be confirmed. Try again or reload to check the latest details.',
        );
      }
    } finally {
      pendingSave.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <div className="profile-page">
      <div className="home-welcome">
        <div className="content-width profile-intro organization-intro">
          <div>
            <p className="organization-label">Organization profile</p>
            <h1>{profile.name}</h1>
            {profile.isVerified && (
              <p className="organization-verified">
                <CircleCheck aria-hidden="true" /> Verified
              </p>
            )}
          </div>
          <div className="organization-form-actions organization-header-actions">
            <FollowButton
              key={account.id}
              kind="organization"
              id={profile.id}
              name={profile.name}
              accessToken={accessToken}
              onUnauthorized={onUnauthorized}
            />
            {canEdit && !draft && (
              <button
                ref={editButton}
                className="button primary"
                onClick={() => {
                  setSaved(false);
                  setDraft({
                    name: profile.name,
                    description: profile.description ?? '',
                    website: profile.website ?? '',
                  });
                  requestAnimationFrame(() =>
                    document.getElementById('organization-name')?.focus(),
                  );
                }}
              >
                <Pencil aria-hidden="true" /> Edit profile
              </button>
            )}
            {canEdit && (
              <ReviewHours
                key={`hours/${account.id}`}
                organizationId={profile.id}
                accessToken={accessToken}
                onUnauthorized={onUnauthorized}
              />
            )}
            {canEditAdmins && (
              <EditOrganizationAdmins
                key={`admins/${account.id}`}
                accessToken={accessToken}
                onUnauthorized={onUnauthorized}
              />
            )}
          </div>
        </div>
      </div>
      <div className="content-width profile-details organization-details">
        {saveError && !draft && (
          <p
            className="form-error organization-wide"
            ref={feedback}
            tabIndex={-1}
            role="alert"
          >
            {saveError}
          </p>
        )}
        {saved && (
          <p className="organization-wide" role="status">
            Organization profile updated.
          </p>
        )}
        {canEdit && draft && (
          <form
            className="profile-card organization-wide"
            aria-labelledby="organization-edit"
            onSubmit={(event) => void save(event)}
          >
            <h2 id="organization-edit">Edit organization profile</h2>
            <fieldset disabled={saving}>
              <label htmlFor="organization-name">
                Organization name
                <input
                  id="organization-name"
                  required
                  value={draft.name}
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value })
                  }
                />
              </label>
              <label>
                Description
                <textarea
                  rows={4}
                  value={draft.description}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                />
              </label>
              <label>
                Website
                <input
                  type="url"
                  value={draft.website}
                  onChange={(event) =>
                    setDraft({ ...draft, website: event.target.value })
                  }
                />
              </label>
              <InterestPicker interests={interests} />
              {saveError && (
                <p className="form-error" role="alert">
                  {saveError}
                </p>
              )}
              <div className="organization-form-actions">
                <button className="button primary" type="submit">
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
                <button className="button" type="button" onClick={closeEditor}>
                  Cancel
                </button>
              </div>
            </fieldset>
          </form>
        )}
        <div className="profile-community">
          <section
            className="profile-card"
            aria-labelledby="organization-about"
          >
            <h2 id="organization-about">About</h2>
            {profile.description?.trim() ? (
              <p className="profile-bio">{profile.description}</p>
            ) : (
              <p className="profile-empty">No description yet.</p>
            )}
            <ProfileInterestTags
              interests={interests}
              editing={canEdit && draft !== undefined}
            />
          </section>
          <VerifiedHoursCard
            id={profile.id}
            kind="organization"
            accessToken={accessToken}
            onUnauthorized={onUnauthorized}
          />
        </div>
        <section
          className="profile-card"
          aria-labelledby="organization-details"
        >
          <h2 id="organization-details">Organization details</h2>
          <dl>
            <dt>Website</dt>
            <dd>
              {website ? (
                <a
                  className="organization-website"
                  href={website.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {profile.website
                    ?.replace(/^https?:\/\//i, '')
                    .replace(/\/$/, '')}{' '}
                  <ArrowUpRight aria-hidden="true" />
                </a>
              ) : (
                <span className="profile-empty">No website listed.</span>
              )}
            </dd>
            <dt>On SOWCIAL since</dt>
            <dd>
              <time dateTime={profile.createdAt}>
                {monthAndYear.format(new Date(profile.createdAt))}
              </time>
            </dd>
          </dl>
        </section>
        <OrganizationOpportunities
          id={id}
          accessToken={accessToken}
          canPublish={canEdit}
          canViewAttendees={canManage}
          onUnauthorized={onUnauthorized}
        />
      </div>
    </div>
  );
}
