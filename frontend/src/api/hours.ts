import { object, request } from './auth';

export type HourClaimStatus = 'PENDING' | 'APPROVED' | 'DENIED';

export type HourClaimInput = {
  organizationId: string;
  eventId?: string;
  workDate: string;
  hours: number;
  description: string;
};

export type HourClaim = {
  id: string;
  organizationName: string;
  eventTitle: string | null;
  workDate: string;
  hours: number;
  description: string;
  status: HourClaimStatus;
  submittedAt: string;
  decidedAt: string | null;
};

export type HourDecision = 'APPROVED' | 'DENIED';

export type ReviewHourClaim = HourClaim & {
  organizationId: string;
  volunteerFirstName: string;
  volunteerLastName: string;
  canReview: boolean;
};

type HourClaimPage<T> = { items: T[]; hasNext: boolean };

const personalPath = '/users/me/hours';
const reviewPath = '/organizations/me/hours';
const pageSize = 20;
export const lastHoursPage = 10000;

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isHourClaim(value: unknown): value is HourClaim {
  return (
    object(value) &&
    typeof value.id === 'string' &&
    typeof value.organizationName === 'string' &&
    (value.eventTitle === null || typeof value.eventTitle === 'string') &&
    typeof value.workDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.workDate) &&
    isTimestamp(value.workDate) &&
    typeof value.hours === 'number' &&
    value.hours >= 0.01 &&
    value.hours <= 24 &&
    typeof value.description === 'string' &&
    (value.status === 'PENDING' ||
      value.status === 'APPROVED' ||
      value.status === 'DENIED') &&
    isTimestamp(value.submittedAt) &&
    (value.decidedAt === null || isTimestamp(value.decidedAt))
  );
}

function hourClaimPage<T>(
  path: string,
  page: number,
  token: string,
  signal: AbortSignal,
  isItem: (value: unknown) => value is T,
  size = pageSize,
) {
  return request(
    `${path}?page=${page}&size=${size}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
    (value): value is HourClaimPage<T> =>
      object(value) &&
      value.page === page &&
      value.size === size &&
      Array.isArray(value.items) &&
      value.items.every(isItem) &&
      typeof value.hasNext === 'boolean',
    signal,
  );
}

export function listMyHours(page: number, token: string, signal: AbortSignal) {
  return hourClaimPage(personalPath, page, token, signal, isHourClaim);
}

function isReviewClaim(
  value: unknown,
  organizationId: string,
): value is ReviewHourClaim {
  return (
    object(value) &&
    value.organizationId === organizationId &&
    typeof value.volunteerFirstName === 'string' &&
    typeof value.volunteerLastName === 'string' &&
    typeof value.canReview === 'boolean' &&
    isHourClaim(value)
  );
}

export function listPendingHourClaims(
  organizationId: string,
  page: number,
  token: string,
  signal: AbortSignal,
  size = pageSize,
) {
  return hourClaimPage(
    reviewPath,
    page,
    token,
    signal,
    (value): value is ReviewHourClaim =>
      isReviewClaim(value, organizationId) && value.status === 'PENDING',
    size,
  );
}

export function decideHourClaim(
  organizationId: string,
  id: string,
  status: HourDecision,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `${reviewPath}/${encodeURIComponent(id)}/decision`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status }),
    },
    (value): value is ReviewHourClaim =>
      isReviewClaim(value, organizationId) &&
      value.id === id &&
      value.status === status &&
      !value.canReview &&
      value.decidedAt !== null,
    signal,
  );
}

export function submitHourClaim(
  input: HourClaimInput,
  token: string,
  signal: AbortSignal,
) {
  return request(
    personalPath,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    },
    (value): value is HourClaim =>
      isHourClaim(value) && value.status === 'PENDING',
    signal,
  );
}

export type VerifiedHoursTotal = { totalHours: number };

export type VolunteerHoursSummary = VerifiedHoursTotal & {
  organizations: {
    organizationId: string;
    organizationName: string;
    hours: number;
  }[];
};

function isHourTotal(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isVerifiedHoursTotal(value: unknown): value is VerifiedHoursTotal {
  return object(value) && isHourTotal(value.totalHours);
}

function isVolunteerHoursSummary(
  value: unknown,
): value is VolunteerHoursSummary {
  return (
    object(value) &&
    isHourTotal(value.totalHours) &&
    Array.isArray(value.organizations) &&
    value.organizations.every(
      (item: unknown) =>
        object(item) &&
        typeof item.organizationId === 'string' &&
        typeof item.organizationName === 'string' &&
        isHourTotal(item.hours) &&
        item.hours > 0,
    )
  );
}

export function loadVolunteerHours(
  id: string,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `/users/${encodeURIComponent(id)}/volunteer-hours`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
    isVolunteerHoursSummary,
    signal,
  );
}

export function loadOrganizationHours(
  id: string,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `/organizations/${encodeURIComponent(id)}/volunteer-hours`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
    isVerifiedHoursTotal,
    signal,
  );
}
