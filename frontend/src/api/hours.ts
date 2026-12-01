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

type HourClaimPage = { items: HourClaim[]; hasNext: boolean };

const path = '/users/me/hours';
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

export function listMyHours(page: number, token: string, signal: AbortSignal) {
  return request(
    `${path}?page=${page}&size=${pageSize}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
    (value): value is HourClaimPage =>
      object(value) &&
      value.page === page &&
      value.size === pageSize &&
      Array.isArray(value.items) &&
      value.items.every(isHourClaim) &&
      typeof value.hasNext === 'boolean',
    signal,
  );
}

export function submitHourClaim(
  input: HourClaimInput,
  token: string,
  signal: AbortSignal,
) {
  return request(
    path,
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
