// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FollowButton } from './FollowButton';

const id = '487c28a7-f0d2-4fd8-91b6-5ed67b238f9f';
const token = 'test-token';
const subject = 'Jordan Davis';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function status(following: boolean) {
  return json({ targetId: id, following });
}

beforeEach(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  ['member', 'users'],
  ['organization', 'organizations'],
] as const)(
  'follows and confirms unfollow for a %s',
  async (kind, resource) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(status(false))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const user = userEvent.setup();
    render(
      <FollowButton
        {...{ kind, id }}
        name={subject}
        accessToken={token}
        onUnauthorized={vi.fn()}
      />,
    );

    const follow = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Follow',
    });
    await waitFor(() => expect(follow.disabled).toBe(false));
    await user.click(follow);
    const following = await screen.findByRole('button', { name: 'Following' });
    await user.click(following);
    const confirmation = within(
      screen.getByRole('dialog', { name: 'Unfollow' }),
    );
    expect(confirmation.getByText(subject)).toBeTruthy();
    expect(document.activeElement).toBe(
      confirmation.getByRole('button', { name: 'Cancel' }),
    );
    await user.click(confirmation.getByRole('button', { name: 'Cancel' }));
    expect(fetch).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(document.activeElement).toBe(following));

    await user.click(following);
    await user.click(
      within(screen.getByRole('dialog', { name: 'Unfollow' })).getByRole(
        'button',
        { name: 'Unfollow' },
      ),
    );
    await screen.findByRole('button', { name: 'Follow' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      fetch.mock.calls.map(([url, options]) => ({
        url,
        method: options?.method,
        headers: options?.headers,
        body: options?.body,
      })),
    ).toEqual(
      ['GET', 'PUT', 'DELETE'].map((method) => ({
        url: `/api/${resource}/${id}/follow`,
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        body: undefined,
      })),
    );
  },
);

it('keeps the confirmed state and confirmation open when unfollow fails', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(status(true))
    .mockResolvedValueOnce(json({ code: 'FOLLOW_UNAVAILABLE' }, 503))
    .mockResolvedValueOnce(status(true));
  vi.stubGlobal('fetch', fetch);
  const user = userEvent.setup();
  render(
    <FollowButton
      kind="member"
      id={id}
      name={subject}
      accessToken={token}
      onUnauthorized={vi.fn()}
    />,
  );

  await user.click(await screen.findByRole('button', { name: 'Following' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Unfollow' }));
  await user.click(dialog.getByRole('button', { name: 'Unfollow' }));
  expect((await dialog.findByRole('alert')).textContent).toContain(
    'Couldn’t confirm that you unfollowed',
  );
  expect(fetch.mock.calls.map(([, options]) => options?.method)).toEqual([
    'GET',
    'DELETE',
    'GET',
  ]);
  await user.click(dialog.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'Following' })).toBeTruthy();
});

it('offers retry for an unavailable status and expires the session on unauthorized', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json({ code: 'FOLLOW_UNAVAILABLE' }, 503))
    .mockResolvedValueOnce(json({ code: 'UNAUTHORIZED' }, 401));
  vi.stubGlobal('fetch', fetch);
  const onUnauthorized = vi.fn();
  render(
    <FollowButton
      kind="member"
      id={id}
      name={subject}
      accessToken={token}
      onUnauthorized={onUnauthorized}
    />,
  );

  expect((await screen.findByRole('alert')).textContent).toContain(
    'Couldn’t load follow status',
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Retry follow status' }),
  );
  await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
});
