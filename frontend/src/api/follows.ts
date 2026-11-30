import { object, request } from './auth';

export type FollowTarget = {
  id: string;
  kind: 'member' | 'organization';
};

type FollowStatus = { targetId: string; following: boolean };

function followPath({ id, kind }: FollowTarget) {
  const resource = kind === 'member' ? 'users' : 'organizations';
  return `/${resource}/${encodeURIComponent(id)}/follow`;
}

function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json' };
}

export async function loadFollowStatus(
  target: FollowTarget,
  token: string,
  signal: AbortSignal,
) {
  const result = await request(
    followPath(target),
    { method: 'GET', headers: headers(token) },
    (value): value is FollowStatus =>
      object(value) &&
      value.targetId === target.id.toLowerCase() &&
      typeof value.following === 'boolean',
    signal,
  );
  return result.following;
}

export function updateFollow(
  target: FollowTarget,
  following: boolean,
  token: string,
  signal: AbortSignal,
) {
  return request(
    followPath(target),
    { method: following ? 'PUT' : 'DELETE', headers: headers(token) },
    (value): value is undefined => value === undefined,
    signal,
  );
}
