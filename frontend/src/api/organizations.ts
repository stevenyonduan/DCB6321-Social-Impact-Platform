import { object, request, type Profile } from './auth';

export type OrganizationProfile = {
  id: string;
  name: string;
  description: string | null;
  website: string | null;
  isVerified: boolean;
  createdAt: string;
};

type OrganizationPatch = Partial<
  Pick<OrganizationProfile, 'name' | 'description' | 'website'>
>;

export type OrganizationInput = Pick<
  OrganizationProfile,
  'name' | 'description' | 'website'
>;

export function isOrganizationProfile(
  value: unknown,
): value is OrganizationProfile {
  return (
    object(value) &&
    typeof value.id === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value.id) &&
    typeof value.name === 'string' &&
    (value.description === null || typeof value.description === 'string') &&
    (value.website === null || typeof value.website === 'string') &&
    typeof value.isVerified === 'boolean' &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt))
  );
}

export async function createOrganization(
  input: OrganizationInput,
  accessToken: string,
  signal: AbortSignal,
) {
  const { name, description, website } = input;
  const created = await request(
    '/organizations',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name, description, website }),
    },
    (
      value,
    ): value is {
      organization: OrganizationProfile;
      ownerId: string;
      organizationRole: 'OWNER';
    } =>
      object(value) &&
      isOrganizationProfile(value.organization) &&
      typeof value.ownerId === 'string' &&
      value.organizationRole === 'OWNER',
    signal,
  );
  return created.organization;
}

export function canEditOrganization(profile: Profile, organizationId: string) {
  return (
    (profile.organizationRole === 'OWNER' ||
      profile.organizationRole === 'ADMIN') &&
    profile.organizationId === organizationId
  );
}

export function addOrganizationAdmin(
  email: string,
  accessToken: string,
  signal: AbortSignal,
) {
  return request(
    '/organizations/me/admins',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email }),
    },
    (value): value is undefined => value === undefined,
    signal,
  );
}

export type OrganizationTeamMember = {
  id: string;
  firstName: string;
  lastName: string;
  organizationRole: 'OWNER' | 'ADMIN';
  email?: string;
  avatarUrl?: string;
};

function isTeamMember(value: unknown): value is OrganizationTeamMember {
  return (
    object(value) &&
    typeof value.id === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value.id) &&
    typeof value.firstName === 'string' &&
    typeof value.lastName === 'string' &&
    (value.organizationRole === 'OWNER' ||
      value.organizationRole === 'ADMIN') &&
    (value.email === undefined || typeof value.email === 'string') &&
    (value.avatarUrl === undefined || typeof value.avatarUrl === 'string')
  );
}

export function loadOrganizationTeam(accessToken: string, signal: AbortSignal) {
  return request(
    '/organizations/me/admins',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    (value): value is OrganizationTeamMember[] =>
      Array.isArray(value) && value.every(isTeamMember),
    signal,
  );
}

export function removeOrganizationAdmin(
  userId: string,
  accessToken: string,
  signal: AbortSignal,
) {
  return request(
    `/organizations/me/admins/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    (value): value is undefined => value === undefined,
    signal,
  );
}

export function organizationRequest(
  id: string,
  accessToken: string,
  signal: AbortSignal,
  patch?: OrganizationPatch,
) {
  return request(
    `/organizations/${encodeURIComponent(id)}`,
    {
      method: patch ? 'PATCH' : 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        ...(patch && { 'Content-Type': 'application/json' }),
      },
      body: patch && JSON.stringify(patch),
    },
    (value): value is OrganizationProfile =>
      isOrganizationProfile(value) && value.id === id,
    signal,
  );
}
