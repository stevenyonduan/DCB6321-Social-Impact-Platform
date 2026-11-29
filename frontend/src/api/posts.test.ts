// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createPost, loadFeed } from './posts';

const post = {
  id: 'post',
  authorId: 'actor',
  authorType: 'ORGANIZATION',
  organizationId: 'org-a',
  organization: { id: 'org-a', name: 'Outreach' },
  textContent: 'Hello',
  imageReference: null,
  createdAt: '2026-11-29T00:00:00Z',
  likeCount: 0,
  commentCount: 0,
  liked: false,
  saved: false,
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  });
afterEach(() => vi.unstubAllGlobals());

it.each([
  { organization: null },
  { organization: { id: 'org-b', name: 'Wrong' } },
  { authorType: 'MEMBER' },
  { authorType: undefined },
  { organization: { id: 'org-a', name: '' } },
])('rejects inconsistent organization identity: %j', async (change) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      json({
        items: [{ ...post, ...change }],
        page: 0,
        size: 20,
        hasNext: false,
      }),
    ),
  );
  await expect(
    loadFeed(0, 'test', new AbortController().signal),
  ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it('supports organization multipart uploads with the same allowlisted fields', async () => {
  const fetch = vi.fn().mockResolvedValue(json(post));
  vi.stubGlobal('fetch', fetch);
  const image = new File(['image'], 'photo.png', { type: 'image/png' });
  await createPost('Hello', image, 'test', new AbortController().signal, true);
  const [path, init] = fetch.mock.calls[0];
  expect(path).toMatch(/\/api\/organizations\/me\/posts$/);
  expect(init.headers).not.toHaveProperty('Content-Type');
  expect([...init.body.keys()]).toEqual(['image', 'textContent']);
});
