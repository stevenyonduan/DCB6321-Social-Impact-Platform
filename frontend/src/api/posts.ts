import { ApiError, object, request, type Profile } from './auth';
import { isInterestList, type Interest } from './interests';
import { canEditOrganization } from './organizations';
import { isAuthorSummary, type AuthorSummary } from './members';

export type RecommendationReason =
  | { type: 'FOLLOWED_AUTHOR' }
  | {
      type: 'MATCHED_INTEREST' | 'MATCHED_POST_INTEREST';
      interestId: string;
      interestName: string;
    };

export type FeedFilters = {
  sort: 'recommended' | 'newest';
  authorType: '' | 'member' | 'organization';
  following: '' | 'following' | 'not-following';
  interestIds: string[];
  recommendedOnly: boolean;
};

export const defaultFeedFilters: FeedFilters = {
  sort: 'recommended',
  authorType: '',
  following: '',
  interestIds: [],
  recommendedOnly: false,
};

export type Post = {
  authorType?: 'MEMBER' | 'ORGANIZATION';
  organizationId?: string | null;
  organization?: { id: string; name: string } | null;
  id: string;
  authorId: string;
  author?: AuthorSummary;
  textContent: string | null;
  imageReference: string | null;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  liked: boolean;
  saved: boolean;
  interestTags?: Interest[];
  following?: boolean;
  recommendationReasons?: RecommendationReason[];
};

export function canManagePost(post: Post, profile: Profile) {
  return post.authorType === 'ORGANIZATION'
    ? Boolean(
        post.organizationId &&
        canEditOrganization(profile, post.organizationId),
      )
    : post.authorId === profile.id;
}

export type PostComment = {
  id: string;
  postId: string;
  authorId: string;
  author?: AuthorSummary;
  content: string;
  createdAt: string;
};

type Page<T> = { items: T[]; hasNext: boolean };
export {
  imageTypes as postImageTypes,
  isUploadImage as isPostImage,
} from './imageFiles';
const maxTextBytes = 16_384;

export function hasPostText(text: string | null) {
  if (!text) return false;
  // Match Java's whitespace and space-character checks, including ASCII separators.
  for (const character of text) {
    const code = character.charCodeAt(0);
    if ((code < 28 || code > 31) && !/[\t-\r\p{Z}]/u.test(character))
      return true;
  }
  return false;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validVisibleAuthor(value: Record<string, unknown>) {
  if (value.authorType === 'ORGANIZATION')
    return (
      isId(value.organizationId) &&
      object(value.organization) &&
      value.organization.id === value.organizationId &&
      typeof value.organization.name === 'string' &&
      value.organization.name.length > 0
    );
  return (
    (value.authorType === undefined || value.authorType === 'MEMBER') &&
    (value.organizationId === undefined || value.organizationId === null) &&
    (value.organization === undefined || value.organization === null)
  );
}

function isPost(value: unknown): value is Post {
  return (
    object(value) &&
    isId(value.id) &&
    isId(value.authorId) &&
    (value.author === undefined ||
      isAuthorSummary(value.author, value.authorId)) &&
    validVisibleAuthor(value) &&
    (value.textContent === null || typeof value.textContent === 'string') &&
    (value.imageReference === null ||
      typeof value.imageReference === 'string') &&
    isTimestamp(value.createdAt) &&
    isCount(value.likeCount) &&
    isCount(value.commentCount) &&
    typeof value.liked === 'boolean' &&
    typeof value.saved === 'boolean' &&
    (value.interestTags === undefined || isInterestList(value.interestTags))
  );
}

type DiscoveryPost = Post & {
  following: boolean;
  recommendationReasons: RecommendationReason[];
};

function isDiscoveryPost(value: unknown): value is DiscoveryPost {
  return (
    isPost(value) &&
    typeof value.following === 'boolean' &&
    Array.isArray(value.recommendationReasons) &&
    value.recommendationReasons.every(
      (reason) =>
        object(reason) &&
        (reason.type === 'FOLLOWED_AUTHOR' ||
          ((reason.type === 'MATCHED_INTEREST' ||
            reason.type === 'MATCHED_POST_INTEREST') &&
            isId(reason.interestId) &&
            isId(reason.interestName))),
    )
  );
}

function isComment(value: unknown, postId: string): value is PostComment {
  return (
    object(value) &&
    isId(value.id) &&
    value.postId === postId &&
    isId(value.authorId) &&
    (value.author === undefined ||
      isAuthorSummary(value.author, value.authorId)) &&
    typeof value.content === 'string' &&
    isTimestamp(value.createdAt)
  );
}

function headers(token: string) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json' };
}

function jsonBody(value: object) {
  const body = JSON.stringify(value);
  if (new TextEncoder().encode(body).length > maxTextBytes)
    throw new ApiError(413, 'REQUEST_TOO_LARGE');
  return body;
}

function readPage<T>(
  path: string,
  page: number,
  size: number,
  token: string,
  validate: (item: unknown) => item is T,
  signal: AbortSignal,
  options?: URLSearchParams,
) {
  const query = new URLSearchParams({ page: String(page), size: String(size) });
  options?.forEach((value, key) => query.set(key, value));
  return request(
    `${path}?${query}`,
    { headers: headers(token) },
    (value): value is Page<T> =>
      object(value) &&
      value.page === page &&
      value.size === size &&
      typeof value.hasNext === 'boolean' &&
      Array.isArray(value.items) &&
      value.items.every(validate),
    signal,
  );
}

async function readCollection<T extends { id: string }>(
  path: string,
  token: string,
  validate: (item: unknown) => item is T,
  signal: AbortSignal,
) {
  const items = new Map<string, T>();
  for (let page = 0; page <= 10_000; page++) {
    const result = await readPage(path, page, 100, token, validate, signal);
    signal.throwIfAborted();
    for (const item of result.items) items.set(item.id, item);
    if (!result.hasNext) return [...items.values()];
  }
  throw new ApiError(200, 'INVALID_RESPONSE');
}

export function loadFeed(page: number, token: string, signal: AbortSignal) {
  return readPage('/posts', page, 20, token, isPost, signal);
}

export function loadPersonalizedFeed(
  page: number,
  filters: FeedFilters,
  token: string,
  signal: AbortSignal,
) {
  const options = new URLSearchParams({ sort: filters.sort });
  if (filters.authorType) options.set('authorType', filters.authorType);
  if (filters.following) options.set('following', filters.following);
  if (filters.interestIds.length)
    options.set('interestIds', filters.interestIds.join(','));
  if (filters.recommendedOnly) options.set('recommendedOnly', 'true');
  return readPage('/posts', page, 20, token, isDiscoveryPost, signal, options);
}

export function loadSavedPosts(token: string, signal: AbortSignal) {
  return readCollection('/users/me/saved-posts', token, isPost, signal);
}

function postPath(id: string) {
  return `/posts/${encodeURIComponent(id)}`;
}

function postRequest(
  id: string,
  init: RequestInit,
  signal: AbortSignal,
  suffix = '',
) {
  return request(
    postPath(id) + suffix,
    init,
    (value): value is Post => isPost(value) && value.id === id,
    signal,
  );
}

export function loadPost(id: string, token: string, signal: AbortSignal) {
  return postRequest(id, { headers: headers(token) }, signal);
}

export async function editPostContent(
  id: string,
  textContent: string | null | undefined,
  token: string,
  signal: AbortSignal,
  interestIds?: string[],
) {
  return postRequest(
    id,
    {
      method: 'PATCH',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: jsonBody({ textContent, interestIds }),
    },
    signal,
  );
}

export function editPostImage(
  id: string,
  image: File | null,
  token: string,
  signal: AbortSignal,
) {
  const body = image ? new FormData() : undefined;
  if (image) body?.append('image', image);
  return postRequest(
    id,
    {
      method: body ? 'PUT' : 'DELETE',
      headers: headers(token),
      body,
    },
    signal,
    '/image',
  );
}

export function deletePost(id: string, token: string, signal: AbortSignal) {
  return request(
    postPath(id),
    { method: 'DELETE', headers: headers(token) },
    (value): value is undefined => value === undefined,
    signal,
  );
}

export function deleteComment(
  postId: string,
  commentId: string,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `${postPath(postId)}/comments/${encodeURIComponent(commentId)}`,
    { method: 'DELETE', headers: headers(token) },
    (value): value is undefined => value === undefined,
    signal,
  );
}

export function loadComments(
  postId: string,
  token: string,
  signal: AbortSignal,
) {
  return readCollection(
    `/posts/${encodeURIComponent(postId)}/comments`,
    token,
    (value): value is PostComment => isComment(value, postId),
    signal,
  );
}

export async function createPost(
  text: string,
  image: File | null,
  token: string,
  signal: AbortSignal,
  asOrganization = false,
  interestIds: string[] = [],
) {
  const requestHeaders = headers(token);
  let body: string | FormData;
  if (image) {
    if (new TextEncoder().encode(text).length > maxTextBytes)
      throw new ApiError(413, 'REQUEST_TOO_LARGE');
    body = new FormData();
    body.append('image', image);
    if (hasPostText(text)) body.append('textContent', text);
    if (interestIds.length) body.append('interestIds', interestIds.join(','));
  } else {
    body = jsonBody({
      textContent: text,
      interestIds: interestIds.length ? interestIds : undefined,
    });
  }
  return request(
    asOrganization ? '/organizations/me/posts' : '/posts',
    {
      method: 'POST',
      headers: image
        ? requestHeaders
        : { ...requestHeaders, 'Content-Type': 'application/json' },
      body,
    },
    isPost,
    signal,
  );
}

export async function createComment(
  postId: string,
  content: string,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `/posts/${encodeURIComponent(postId)}/comments`,
    {
      method: 'POST',
      headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: jsonBody({ content }),
    },
    (value): value is PostComment => isComment(value, postId),
    signal,
  );
}

export function updatePostInteraction(
  postId: string,
  kind: 'like' | 'save',
  enabled: boolean,
  token: string,
  signal: AbortSignal,
) {
  return request(
    `/posts/${encodeURIComponent(postId)}/${kind}`,
    { method: enabled ? 'PUT' : 'DELETE', headers: headers(token) },
    (value): value is undefined => value === undefined,
    signal,
  );
}
