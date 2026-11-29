import { apiFetch, object, request } from './auth';
import { imageTypes, maxImageBytes } from './imageFiles';

export type RegistrationType = 'INTERNAL' | 'EXTERNAL';

export type PublishOpportunityInput = {
  title: string;
  description: string;
  location: string;
  eventStart: string;
  eventEnd: string;
  imageUrl: string | null;
  registrationType: RegistrationType;
  registrationUrl: string | null;
};

export type Opportunity = PublishOpportunityInput & {
  id: string;
  organizationId: string;
  creatorId: string;
  createdAt: string;
};

type OpportunityPage = {
  items: Opportunity[];
  page: number;
  size: number;
  hasNext: boolean;
};

export function opportunityWebUrl(value: string | null) {
  if (!value || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password && url.port !== '0'
      ? url
      : null;
  } catch {
    return null;
  }
}

function isOpportunity(
  value: unknown,
  organizationId: string,
): value is Opportunity {
  return (
    object(value) &&
    value.organizationId === organizationId &&
    ['id', 'creatorId', 'title', 'description', 'location'].every(
      (key) => typeof value[key] === 'string' && value[key].length > 0,
    ) &&
    ['eventStart', 'eventEnd', 'createdAt'].every(
      (key) =>
        typeof value[key] === 'string' &&
        Number.isFinite(Date.parse(value[key])),
    ) &&
    (value.imageUrl === null || typeof value.imageUrl === 'string') &&
    ((value.registrationType === 'INTERNAL' &&
      value.registrationUrl === null) ||
      (value.registrationType === 'EXTERNAL' &&
        typeof value.registrationUrl === 'string'))
  );
}

export function listOpportunities(
  id: string,
  page: number,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `/organizations/${encodeURIComponent(id)}/opportunities?page=${page}&size=20`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
    (value): value is OpportunityPage =>
      object(value) &&
      value.page === page &&
      value.size === 20 &&
      typeof value.hasNext === 'boolean' &&
      Array.isArray(value.items) &&
      value.items.every((item: unknown) => isOpportunity(item, id)),
    signal,
  );
}

async function findUpcomingOpportunity(
  organizationId: string,
  token: string,
  signal: AbortSignal,
  matches: (opportunity: Opportunity) => boolean,
) {
  for (let page = 0; page <= 10_000; page++) {
    const result = await listOpportunities(organizationId, page, token, signal);
    signal.throwIfAborted();
    const opportunity = result.items.find(matches);
    if (opportunity) return opportunity;
    if (!result.hasNext) break;
  }
  return null;
}

export async function loadUpcomingOpportunityDescription(
  organizationId: string,
  eventId: string,
  token: string,
  signal: AbortSignal,
) {
  const opportunity = await findUpcomingOpportunity(
    organizationId,
    token,
    signal,
    (item) => item.id === eventId,
  );
  return opportunity?.description ?? null;
}

export function findMatchingOpportunity(
  organizationId: string,
  draft: PublishOpportunityInput,
  token: string,
  signal: AbortSignal,
) {
  return findUpcomingOpportunity(
    organizationId,
    token,
    signal,
    (item) =>
      item.title === draft.title &&
      item.description === draft.description &&
      item.location === draft.location &&
      Date.parse(item.eventStart) === Date.parse(draft.eventStart) &&
      Date.parse(item.eventEnd) === Date.parse(draft.eventEnd) &&
      item.registrationType === draft.registrationType &&
      item.registrationUrl === draft.registrationUrl,
  );
}

export function publishOpportunity(
  id: string,
  input: PublishOpportunityInput,
  token: string,
  signal: AbortSignal,
  image?: File,
) {
  let body: BodyInit = JSON.stringify(input);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (image) {
    const form = new FormData();
    form.append('details', new Blob([body], { type: 'application/json' }));
    form.append('image', image);
    body = form;
  } else {
    headers['Content-Type'] = 'application/json';
  }
  return request(
    '/organizations/me/opportunities',
    {
      method: 'POST',
      headers,
      body,
    },
    (value): value is Opportunity => isOpportunity(value, id),
    signal,
  );
}

export async function loadOpportunityImage(
  eventId: string,
  token: string,
  signal: AbortSignal,
) {
  const response = await apiFetch(
    `/opportunities/${encodeURIComponent(eventId)}/image`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: imageTypes.join(', '),
      },
    },
    signal,
  );
  if (
    !response.ok ||
    !imageTypes.includes(response.headers.get('Content-Type') ?? '')
  )
    return null;
  const image = await response.blob();
  return image.size > 0 && image.size <= maxImageBytes ? image : null;
}
