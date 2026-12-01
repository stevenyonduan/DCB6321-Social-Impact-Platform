import { object, request } from './auth';

export type AuthorSummary = {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
};

type ProfileName = Pick<AuthorSummary, 'firstName' | 'lastName'>;

export type MemberProfile = AuthorSummary & { bio: string | null };

export function isAuthorSummary(
  value: unknown,
  id: string,
): value is AuthorSummary {
  return (
    object(value) &&
    value.id === id &&
    typeof value.firstName === 'string' &&
    typeof value.lastName === 'string' &&
    (value.avatarUrl === null || typeof value.avatarUrl === 'string')
  );
}

export function isMemberProfile(
  value: unknown,
  id: string,
): value is MemberProfile {
  return (
    object(value) &&
    (value.bio === null || typeof value.bio === 'string') &&
    isAuthorSummary(value, id)
  );
}

export function memberName({ firstName, lastName }: ProfileName) {
  return [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');
}

export function memberInitials({ firstName, lastName }: ProfileName) {
  return [firstName, lastName]
    .map((name) => Array.from(name.trim())[0])
    .join('')
    .toUpperCase();
}

export function loadMemberProfile(
  id: string,
  accessToken: string,
  signal: AbortSignal,
) {
  return request(
    `/users/${encodeURIComponent(id)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    (value): value is MemberProfile => isMemberProfile(value, id),
    signal,
  );
}
