import { ApiError, apiFetch, object, request } from './auth';
import {
  exceedsUploadImageDimensions,
  imageTypes,
  maxImageBytes,
  resizeUploadImage,
} from './imageFiles';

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

type OpportunityCard = PublishOpportunityInput & {
  id: string;
  organizationId: string;
};

export type Opportunity = OpportunityCard & {
  creatorId: string;
  createdAt: string;
};

export type GlobalOpportunity = OpportunityCard & { organizationName: string };

export type OpportunitySort = 'soonest' | 'recommended';

export type OpportunityFilters = {
  startDate: string;
  endDate: string;
  interestIds: string[];
};

export const emptyOpportunityFilters: OpportunityFilters = {
  startDate: '',
  endDate: '',
  interestIds: [],
};

type OpportunityPage<T> = {
  items: T[];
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

function isOpportunityCard(value: unknown): value is OpportunityCard {
  return (
    object(value) &&
    ['id', 'organizationId', 'title', 'description', 'location'].every(
      (key) => typeof value[key] === 'string' && value[key].length > 0,
    ) &&
    ['eventStart', 'eventEnd'].every(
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

function isOpportunity(
  value: unknown,
  organizationId: string,
): value is Opportunity {
  return (
    object(value) &&
    typeof value.creatorId === 'string' &&
    value.creatorId.length > 0 &&
    typeof value.createdAt === 'string' &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    isOpportunityCard(value) &&
    value.organizationId === organizationId
  );
}

export function isGlobalOpportunity(
  value: unknown,
): value is GlobalOpportunity {
  return (
    object(value) &&
    typeof value.organizationName === 'string' &&
    value.organizationName.trim().length > 0 &&
    isOpportunityCard(value)
  );
}

function isOpportunityPage<T>(
  value: unknown,
  page: number,
  isItem: (item: unknown) => item is T,
): value is OpportunityPage<T> {
  return (
    object(value) &&
    value.page === page &&
    value.size === 20 &&
    typeof value.hasNext === 'boolean' &&
    Array.isArray(value.items) &&
    value.items.every(isItem)
  );
}

export function listGlobalOpportunities(
  page: number,
  filters: OpportunityFilters,
  sort: OpportunitySort,
  token: string,
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ page: String(page), size: '20' });
  if (filters.startDate) query.set('startDate', filters.startDate);
  if (filters.endDate) query.set('endDate', filters.endDate);
  if (filters.interestIds.length)
    query.set('interestIds', filters.interestIds.join(','));
  if (sort === 'recommended') query.set('sort', sort);
  return request(
    `/opportunities?${query}`,
    {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    },
    (value): value is OpportunityPage<GlobalOpportunity> =>
      isOpportunityPage(value, page, isGlobalOpportunity),
    signal,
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
    (value): value is OpportunityPage<Opportunity> =>
      isOpportunityPage(value, page, (item): item is Opportunity =>
        isOpportunity(item, id),
      ),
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

function sendOpportunity(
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

export async function publishOpportunity(
  id: string,
  input: PublishOpportunityInput,
  token: string,
  signal: AbortSignal,
  photo?: { file: File; preview: HTMLImageElement | null },
) {
  if (!photo) return sendOpportunity(id, input, token, signal);
  const { file, preview } = photo;
  if (
    preview &&
    !preview.naturalWidth &&
    typeof preview.decode === 'function'
  ) {
    try {
      await preview.decode();
    } catch {
      signal.throwIfAborted();
      throw new ApiError(415, 'OPPORTUNITY_PHOTO_PREPARATION_FAILED');
    }
  }

  signal.throwIfAborted();
  if (!preview || !exceedsUploadImageDimensions(preview)) {
    try {
      return await sendOpportunity(id, input, token, signal, file);
    } catch (error) {
      // Only retry an explicit decoder rejection. An interrupted request may have published.
      if (!(
        preview?.naturalWidth &&
        error instanceof ApiError &&
        error.status === 415 &&
        error.code === 'INVALID_IMAGE'
      ))
        throw error;
    }
  }

  signal.throwIfAborted();
  const resized =
    (await resizeUploadImage(preview, file, 2048)) ??
    (await resizeUploadImage(preview, file, 1024));
  signal.throwIfAborted();
  if (!resized) throw new ApiError(415, 'OPPORTUNITY_PHOTO_PREPARATION_FAILED');
  return sendOpportunity(id, input, token, signal, resized);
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
