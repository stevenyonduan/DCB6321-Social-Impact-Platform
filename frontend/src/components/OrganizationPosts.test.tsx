// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Profile } from '../api/auth';
import type { Post } from '../api/posts';
import { NavigationContext } from '../navigation';
import { CommunityPost } from './CommunityPost';
import { PostComposer } from './PostComposer';

const profile: Profile = {
  id: 'acting-member',
  email: 'private@example.test',
  role: 'STANDARD',
  firstName: 'Acting',
  lastName: 'Member',
  bio: null,
  avatarUrl: null,
  organizationId: 'org-a',
  organizationRole: 'ADMIN',
  createdAt: '2026-11-29T00:00:00Z',
};
const post: Post = {
  id: 'org-post',
  authorId: profile.id,
  author: {
    id: profile.id,
    firstName: 'Acting',
    lastName: 'Member',
    avatarUrl: null,
  },
  authorType: 'ORGANIZATION',
  organizationId: 'org-a',
  organization: { id: 'org-a', name: 'Atlanta Outreach' },
  textContent: 'Join our cleanup',
  imageReference: null,
  createdAt: '2026-11-29T00:00:00Z',
  likeCount: 0,
  commentCount: 0,
  liked: false,
  saved: false,
};
const account = (p = profile) => ({
  profile: p,
  accessToken: 'test',
  onUnauthorized: vi.fn(),
});
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  {
    organizationId: 'org-a',
    organizationRole: 'OWNER' as const,
    allowed: true,
  },
  {
    organizationId: 'org-a',
    organizationRole: 'ADMIN' as const,
    allowed: true,
  },
  {
    organizationId: 'org-b',
    organizationRole: 'OWNER' as const,
    allowed: false,
  },
  { organizationId: null, organizationRole: null, allowed: false },
])(
  'uses organization identity and current permissions: $organizationRole/$organizationId',
  async ({ allowed, ...permissions }) => {
    render(
      <CommunityPost
        post={post}
        account={account({ ...profile, ...permissions })}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('heading', { name: 'Atlanta Outreach' }),
    ).toBeTruthy();
    expect(screen.queryByText('Acting Member')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Post options' }));
    expect(
      Boolean(screen.queryByRole('button', { name: 'Edit content' })),
    ).toBe(allowed);
    expect(Boolean(screen.queryByRole('button', { name: 'Delete post' }))).toBe(
      allowed,
    );
  },
);

it('opens the represented organization from its post author link', async () => {
  const organizationId = '8eb68d90-b02b-4ee5-a633-03a594002e82';
  const navigate = vi.fn();
  render(
    <NavigationContext value={navigate}>
      <CommunityPost
        post={{
          ...post,
          organizationId,
          organization: { id: organizationId, name: 'Atlanta Outreach' },
        }}
        account={account()}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
      />
    </NavigationContext>,
  );

  const name = screen.getByRole('link', { name: 'Atlanta Outreach' });
  expect(name.getAttribute('href')).toBe(`/organizations/${organizationId}`);
  await userEvent.click(name);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    `organizations/${organizationId}`,
  );
});

it('shows persisted member names on personal posts and grants no manager override', async () => {
  render(
    <CommunityPost
      post={{
        ...post,
        authorId: 'other',
        authorType: 'MEMBER',
        organizationId: null,
        organization: null,
        author: {
          id: 'other',
          firstName: 'Jordan',
          lastName: 'Davis',
          avatarUrl: null,
        },
      }}
      account={account()}
      onUpdate={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  expect(screen.getByRole('heading', { name: 'Jordan Davis' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Post options' }));
  expect(screen.queryByRole('button', { name: 'Edit content' })).toBeNull();
});

it('publishes through the selected organization endpoint without identity claims', async () => {
  const fetch = vi.fn().mockResolvedValue(json(post));
  vi.stubGlobal('fetch', fetch);
  const onPosted = vi.fn();
  render(<PostComposer account={account()} onPosted={onPosted} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Share a little good/ }));
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Publish as' }),
    'organization',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Write a post' }),
    'Join our cleanup',
  );
  await user.click(screen.getByRole('button', { name: 'Post' }));
  expect(fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/api\/organizations\/me\/posts$/),
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ textContent: 'Join our cleanup' }),
    }),
  );
  expect(onPosted).toHaveBeenCalledWith(post);
});

it('keeps the personal endpoint as the default and hides the selector from volunteers', async () => {
  const fetch = vi.fn().mockResolvedValue(
    json({
      ...post,
      authorType: 'MEMBER',
      organizationId: null,
      organization: null,
    }),
  );
  vi.stubGlobal('fetch', fetch);
  render(
    <PostComposer
      account={account({
        ...profile,
        organizationId: null,
        organizationRole: null,
      })}
      onPosted={vi.fn()}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Share a little good/ }));
  expect(screen.queryByRole('combobox')).toBeNull();
  await user.type(
    screen.getByRole('textbox', { name: 'Write a post' }),
    'Personal',
  );
  await user.click(screen.getByRole('button', { name: 'Post' }));
  expect(fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/api\/posts$/),
    expect.objectContaining({ method: 'POST' }),
  );
});
