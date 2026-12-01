import { useEffect, useState } from 'react';
import { ApiError } from '../api/auth';
import {
  loadMemberProfile,
  memberName,
  type MemberProfile as Profile,
} from '../api/members';
import { FollowButton } from '../components/FollowButton';
import type { CommunityAccount } from '../components/CommunityPost';
import { MemberAvatar } from '../components/MemberAvatar';
import { MyActivity } from '../components/MyActivity';
import { PageLink } from '../components/PageLink';
import {
  PersonalProfileLayout,
  ProfileBio,
} from '../components/PersonalProfileLayout';

import { VerifiedHoursCard } from '../components/VerifiedHoursCard';

export function MemberProfile({
  id,
  account,
}: {
  id: string;
  account: CommunityAccount;
}) {
  const { accessToken, onUnauthorized } = account;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Profile | 'missing' | 'error'>();

  useEffect(() => {
    const controller = new AbortController();
    void loadMemberProfile(id, accessToken, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setResult(profile);
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else
          setResult(
            failure instanceof ApiError && failure.status === 404
              ? 'missing'
              : 'error',
          );
      },
    );
    return () => controller.abort();
  }, [accessToken, attempt, id, onUnauthorized]);

  if (!result || typeof result === 'string') {
    return (
      <section className="content-width organization-status">
        {!result ? (
          <p role="status">Loading member profile…</p>
        ) : (
          <>
            <p role="alert">
              {result === 'missing'
                ? 'This member profile is unavailable.'
                : 'Couldn’t load this member profile.'}
            </p>
            {result === 'error' ? (
              <button
                className="button primary"
                type="button"
                onClick={() => {
                  setResult(undefined);
                  setAttempt((value) => value + 1);
                }}
              >
                Try again
              </button>
            ) : (
              <PageLink className="text-link" page="home">
                Back to Home
              </PageLink>
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <PersonalProfileLayout
      name={memberName(result)}
      actions={
        result.id !== account.profile.id && (
          <FollowButton
            kind="member"
            id={result.id}
            name={memberName(result)}
            accessToken={accessToken}
            onUnauthorized={onUnauthorized}
          />
        )
      }
      avatar={
        <MemberAvatar
          member={result}
          accessToken={accessToken}
          className="profile-avatar"
        />
      }
    >
      <div className="profile-community">
        <ProfileBio bio={result.bio} />
        <MyActivity account={account} authorId={result.id} />
      </div>
      <div className="profile-sidebar">
        <VerifiedHoursCard
          id={result.id}
          kind="member"
          accessToken={accessToken}
          onUnauthorized={onUnauthorized}
        />
      </div>
    </PersonalProfileLayout>
  );
}
