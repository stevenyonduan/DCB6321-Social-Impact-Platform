import { object, request } from './auth';
import { isMemberProfile, type MemberProfile } from './members';
import { isGlobalOpportunity, type GlobalOpportunity } from './opportunities';
import {
  isOrganizationProfile,
  type OrganizationProfile,
} from './organizations';

export const searchCategories = [
  'opportunities',
  'organizations',
  'people',
] as const;
export type SearchCategory = (typeof searchCategories)[number];

export type SearchHit =
  | { category: 'opportunities'; item: GlobalOpportunity }
  | { category: 'organizations'; item: OrganizationProfile }
  | { category: 'people'; item: MemberProfile };

type SearchResponse<T> = { items: T[]; hasNext: boolean };
export const searchCategoryLabels: Record<SearchCategory, string> = {
  opportunities: 'Opportunities',
  organizations: 'Organizations',
  people: 'People',
};

export async function searchDirectory(
  category: SearchCategory,
  query: string,
  page: number,
  accessToken: string,
  signal: AbortSignal,
  pageSize = 20,
): Promise<SearchResponse<SearchHit>> {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    size: String(pageSize),
  });
  const path = `/search/${category}?${params}`;

  async function load<T>(isItem: (value: unknown) => value is T) {
    return request(
      path,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      (data): data is SearchResponse<T> =>
        object(data) &&
        data.page === page &&
        data.size === pageSize &&
        Array.isArray(data.items) &&
        data.items.length <= pageSize &&
        data.items.every(isItem) &&
        typeof data.hasNext === 'boolean',
      signal,
    );
  }

  switch (category) {
    case 'opportunities': {
      const data = await load(isGlobalOpportunity);
      return { ...data, items: data.items.map((item) => ({ category, item })) };
    }
    case 'organizations': {
      const data = await load(isOrganizationProfile);
      return { ...data, items: data.items.map((item) => ({ category, item })) };
    }
    case 'people': {
      const data = await load(
        (value): value is MemberProfile =>
          object(value) &&
          typeof value.id === 'string' &&
          /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value.id) &&
          isMemberProfile(value, value.id),
      );
      return { ...data, items: data.items.map((item) => ({ category, item })) };
    }
  }
}
