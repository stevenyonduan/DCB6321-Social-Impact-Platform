// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
  act,
  fireEvent,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { loadInterestCatalog } from './api/interests';
import { loadFollowStatus, updateFollow } from './api/follows';
import { ApiError } from './api/auth';
import { loadOrganizationHours, loadVolunteerHours } from './api/hours';

vi.mock('./api/hours', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/hours')>()),
  loadVolunteerHours: vi.fn(),
  loadOrganizationHours: vi.fn(),
}));

vi.mock('./api/follows', () => ({
  loadFollowStatus: vi.fn(async () => false),
  updateFollow: vi.fn(async () => undefined),
}));

vi.mock('./api/interests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/interests')>()),
  loadInterestCatalog: vi.fn(async () => []),
  loadInterestSelection: async () => [],
  saveInterestSelection: async () => [],
}));

const auth = vi.hoisted(() => ({
  listeners: new Set<(event: string, session: unknown) => void>(),
  getSession: vi.fn(),
  setSession: vi.fn(),
  signOut: vi.fn(),
  storageFrom: vi.fn(),
}));
vi.mock('./auth/client', () => ({
  authClient: () => ({
    storage: { from: auth.storageFrom },
    auth: {
      ...auth,
      onAuthStateChange: (
        listener: (event: string, session: unknown) => void,
      ) => {
        auth.listeners.add(listener);
        return {
          data: {
            subscription: {
              unsubscribe: () => auth.listeners.delete(listener),
            },
          },
        };
      },
    },
  }),
  forgetStoredSession: () => localStorage.removeItem('sow-auth-session'),
}));

const id = 'b6034174-d377-4ad4-b96a-6777660143e6';
const organizationId = 'a975e6c1-38b9-438a-a798-12741f117870';
const organizationPath = `/organizations/${organizationId}`;
const opportunityPath = `/api${organizationPath}/opportunities?page=0&size=20`;
const globalOpportunityPath = '/api/opportunities?page=0&size=20';
const emptyOpportunities = { items: [], page: 0, size: 20, hasNext: false };
const feedPath = '/api/posts?page=0&size=20';
const homeFeedPath = `${feedPath}&sort=recommended`;
const emptyFeed = { items: [], page: 0, size: 20, hasNext: false };
const organization = {
  id: organizationId,
  name: 'Atlanta Community Gardens',
  description: 'Neighbors growing food together.',
  website: 'https://example.org/',
  isVerified: true,
  createdAt: '2026-11-01T18:00:00Z',
};
const profile = {
  id,
  email: 'sam@example.com',
  role: 'STANDARD',
  firstName: 'Sam',
  lastName: 'Example',
  bio: null,
  avatarUrl: null,
  organizationId: null,
  organizationRole: null,
  createdAt: '2026-11-01T18:00:00Z',
};
const session = () => ({
  access_token: 'access-token',
  refresh_token: 'refresh-token',
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id },
});
const result = () => ({
  user: profile,
  session: {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    tokenType: 'bearer',
    expiresIn: 3600,
    expiresAt: session().expires_at,
  },
});
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function discoveryPost<T extends object>(post: T) {
  return { following: false, recommendationReasons: [], ...post };
}

function emit(event: string, value: unknown) {
  for (const listener of auth.listeners) listener(event, value);
}
function restore() {
  localStorage.setItem('sow-auth-session', JSON.stringify(session()));
}

describe('directory search', () => {
  const query = 'park & cleanup';
  const searchPath = (category: string, page = 0, term = query, size = '20') =>
    `/api/search/${category}?${new URLSearchParams({ q: term, page: String(page), size })}`;
  const opportunity = {
    id: '3a5b0fd2-7d4a-4bd9-8d71-dca84dd08792',
    organizationId,
    organizationName: organization.name,
    title: 'Piedmont Park Cleanup',
    description: 'Pick up litter by the walking paths.',
    location: 'Atlanta, GA',
    eventStart: '2099-01-15T15:00:00Z',
    eventEnd: '2099-01-15T17:00:00Z',
    imageUrl: null,
    registrationType: 'EXTERNAL',
    registrationUrl: 'https://example.org/register',
  };
  const member = {
    id: 'da4b6681-8301-4313-b734-ad76030d0446',
    firstName: 'Jordan',
    lastName: 'Davis',
    bio: 'I volunteer on weekends.',
    avatarUrl: null,
  };
  const fallback = (url: string) => {
    if (url === '/api/users/me') return json(profile);
    if (url === globalOpportunityPath || url === opportunityPath)
      return json(emptyOpportunities);
    if (url === homeFeedPath || url === feedPath) return json(emptyFeed);
    if (url === `/api${organizationPath}`) return json(organization);
    if (url === `/api/users/${member.id}`) return json(member);
    throw new Error('Unexpected request');
  };

  async function searchFromFeed(term = query) {
    const user = userEvent.setup();
    const field = await screen.findByRole('searchbox');
    await user.type(field, `${term}{Enter}`);
    return user;
  }

  it('previews two ranked hits per category and opens a result from the keyboard', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const otherOpportunity = {
      ...opportunity,
      id: 'second-event',
      title: 'Creek Cleanup',
    };
    const avatarUrl = 'https://example.test/preview-avatar.jpg';
    const otherMember = {
      ...member,
      id: profile.id,
      firstName: 'Sam',
      lastName: 'Example',
    };
    const previewPage = { ...emptyOpportunities, size: 2 };
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === searchPath('opportunities', 0, query, '2'))
        return json({
          ...previewPage,
          items: [opportunity, otherOpportunity],
          hasNext: true,
        });
      if (url === searchPath('organizations', 0, query, '2'))
        return json({ ...previewPage, items: [organization] });
      if (url === searchPath('people', 0, query, '2'))
        return json({
          ...previewPage,
          items: [{ ...member, avatarUrl }, otherMember],
        });
      return fallback(String(url));
    });

    const user = userEvent.setup();
    render(<App />);
    const field = await screen.findByRole('searchbox');
    await user.type(field, query);
    const preview = within(
      screen.getByRole('region', { name: 'Search preview' }),
    );
    const person = await preview.findByRole('button', { name: 'Jordan Davis' });
    const fallbackPerson = preview.getByRole('button', { name: 'Sam Example' });
    expect(person.querySelector('img')?.getAttribute('src')).toBe(avatarUrl);
    expect(fallbackPerson.querySelector('.community-avatar')?.textContent).toBe(
      'SE',
    );
    expect(
      preview.getAllByRole('heading').map((heading) => heading.textContent),
    ).toEqual(['Opportunities', 'Organizations', 'People']);
    expect(preview.getAllByRole('button')).toEqual([
      preview.getByRole('button', { name: opportunity.title }),
      preview.getByRole('button', { name: otherOpportunity.title }),
      preview.getByRole('button', { name: organization.name }),
      person,
      fallbackPerson,
      preview.getByRole('button', { name: 'See all results' }),
    ]);
    await user.keyboard('{ArrowDown}{Enter}');
    const dialog = await screen.findByRole('dialog', {
      name: opportunity.title,
    });
    expect(window.location.pathname).toBe('/home');
    expect(
      within(dialog).getByRole('link', { name: 'Register on example.org' }),
    ).toBeTruthy();
    await user.click(
      within(dialog).getByRole('button', { name: 'Close event details' }),
    );
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(screen.queryByRole('region', { name: 'Search preview' })).toBeNull();

    await user.clear(field);
    await user.type(field, query);
    const people = await screen.findByRole('button', { name: 'Jordan Davis' });
    await user.click(people);
    await screen.findByRole('heading', { name: 'Jordan Davis', level: 1 });
    expect(window.location.pathname).toBe(`/members/${member.id}`);
  });

  it('aborts stale previews and opens full results even when the current preview is empty', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    let finishStale: ((response: Response) => void) | undefined;
    let staleSignal: AbortSignal | null | undefined;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === searchPath('opportunities', 0, 'old', '2')) {
        staleSignal = options?.signal;
        return new Promise((resolve) => {
          finishStale = resolve;
        });
      }
      if (
        String(url).includes('/api/search/') &&
        String(url).endsWith('&size=2')
      )
        return json({ ...emptyOpportunities, size: 2 });
      if (
        url === searchPath('opportunities', 0, 'new') ||
        url === searchPath('opportunities', 0, 'x')
      )
        return json(emptyOpportunities);
      return fallback(String(url));
    });
    const user = userEvent.setup();
    render(<App />);
    const field = await screen.findByRole('searchbox');
    await user.type(field, 'x');
    expect(screen.queryByRole('region', { name: 'Search preview' })).toBeNull();
    await user.keyboard('{Enter}');
    await screen.findByText('No opportunities found for “x”.');
    const resultsField = screen.getByRole('searchbox');
    await user.clear(resultsField);
    await user.type(resultsField, 'old');
    await waitFor(() => expect(staleSignal).toBeDefined());
    await user.clear(resultsField);
    await user.type(resultsField, 'new');
    expect(staleSignal?.aborted).toBe(true);
    await act(async () =>
      finishStale?.(
        json({ ...emptyOpportunities, size: 2, items: [opportunity] }),
      ),
    );
    await screen.findByText('No preview matches.');
    expect(screen.queryByText(opportunity.title)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'People' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Search preview' })).toBeNull();
    await user.type(resultsField, ' ');
    await user.click(screen.getByRole('button', { name: 'See all results' }));
    await screen.findByText('No opportunities found for “new”.');
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(
      'Opportunities',
    );
  });

  it('opens opportunities first, appends ranked pages, and opens the existing details dialog', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const next = { ...opportunity, id: 'second-event', title: 'Creek Cleanup' };
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === searchPath('opportunities'))
        return json({
          ...emptyOpportunities,
          items: [opportunity],
          hasNext: true,
        });
      if (url === searchPath('opportunities', 1))
        return json({
          ...emptyOpportunities,
          page: 1,
          items: [opportunity, next],
        });
      return fallback(String(url));
    });

    render(<App />);
    const user = await searchFromFeed('  park &  cleanup  ');
    const event = await screen.findByRole('button', {
      name: opportunity.title,
    });
    expect(window.location.pathname).toBe('/search');
    expect(window.location.search).toBe('');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Opportunities',
      'Organizations',
      'People',
    ]);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(
      'Opportunities',
    );
    expect(fetch).toHaveBeenCalledWith(
      searchPath('opportunities'),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).includes('/api/search/')),
    ).toHaveLength(1);

    await user.click(event);
    const details = within(
      screen.getByRole('dialog', { name: opportunity.title }),
    );
    expect(
      details
        .getByRole('link', { name: 'Register on example.org' })
        .getAttribute('href'),
    ).toBe(opportunity.registrationUrl);
    await user.click(
      details.getByRole('button', { name: 'Close event details' }),
    );
    await waitFor(() => expect(document.activeElement).toBe(event));

    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByRole('button', { name: next.title });
    expect(
      screen
        .getAllByRole('listitem')
        .filter((row) => row.matches('.search-result'))
        .map((row) => within(row).getByRole('heading').textContent),
    ).toEqual([opportunity.title, next.title]);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('switches categories, opens both profile types, and restores results on Back', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === searchPath('opportunities')) return json(emptyOpportunities);
      if (url === searchPath('organizations'))
        return json({ ...emptyOpportunities, items: [organization] });
      if (url === searchPath('people'))
        return json({ ...emptyOpportunities, items: [member] });
      return fallback(String(url));
    });
    render(<App />);
    const user = await searchFromFeed();
    await screen.findByText(`No opportunities found for “${query}”.`);

    await user.click(screen.getByRole('tab', { name: 'Organizations' }));
    await user.click(
      await screen.findByRole('link', { name: organization.name }),
    );
    await screen.findByRole('heading', { name: organization.name, level: 1 });
    window.history.back();
    await screen.findByRole('link', { name: organization.name });
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(
      'Organizations',
    );
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe(query);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => url === searchPath('organizations')),
    ).toHaveLength(1);

    screen.getByRole('tab', { selected: true }).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(await screen.findByRole('link', { name: 'Jordan Davis' }));
    await screen.findByRole('heading', { name: 'Jordan Davis', level: 1 });
    expect(window.location.pathname).toBe(`/members/${member.id}`);
  });

  it('ignores outdated requests, retries the active category, and resets on a new query', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    let finishOldRequest: ((response: Response) => void) | undefined;
    let oldSignal: AbortSignal | null | undefined;
    let peopleAttempts = 0;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === searchPath('opportunities')) {
        oldSignal = options?.signal;
        return new Promise((resolve) => {
          finishOldRequest = resolve;
        });
      }
      if (url === searchPath('people')) {
        peopleAttempts++;
        if (peopleAttempts === 1)
          return json({ code: 'SEARCH_UNAVAILABLE' }, 503);
        return json(emptyOpportunities);
      }
      if (url === searchPath('opportunities', 0, 'gardens'))
        return json(emptyOpportunities);
      return fallback(String(url));
    });

    render(<App />);
    const user = await searchFromFeed();
    await screen.findByText('Searching opportunities…');
    await waitFor(() => expect(oldSignal).toBeDefined());
    await user.click(screen.getByRole('tab', { name: 'People' }));
    await screen.findByText('Couldn’t load search results.');
    expect(oldSignal?.aborted).toBe(true);
    await act(async () =>
      finishOldRequest?.(json({ ...emptyOpportunities, items: [opportunity] })),
    );
    expect(screen.queryByText(opportunity.title)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(`No people found for “${query}”.`);
    expect(peopleAttempts).toBe(2);
    const field = screen.getByRole('searchbox');
    await user.clear(field);
    await user.type(field, 'gardens{Enter}');
    await screen.findByText('No opportunities found for “gardens”.');
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(
      'Opportunities',
    );
  });

  it('requires sign-in and uses the session-expiry flow for a 401', async () => {
    window.history.replaceState(null, '', '/search');
    const signedOut = render(<App />);
    await screen.findByLabelText('Email address');
    expect(screen.queryByRole('searchbox')).toBeNull();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    signedOut.unmount();

    restore();
    window.history.replaceState(null, '', '/home');
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === searchPath('opportunities'))
        return json({ code: 'UNAUTHORIZED' }, 401);
      return fallback(String(url));
    });
    render(<App />);
    await searchFromFeed();
    await screen.findByLabelText('Email address');
    expect(screen.queryByRole('tablist')).toBeNull();
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });
});

describe('organization profile', () => {
  it.each(['/profile', organizationPath])(
    'opens the feed when a signed-in user clicks the logo from %s',
    async (path) => {
      restore();
      window.history.replaceState(null, '', path);
      vi.mocked(fetch)
        .mockResolvedValueOnce(json(profile))
        .mockResolvedValueOnce(json(organization));
      render(<App />);
      await userEvent.click(
        await screen.findByRole('link', { name: 'SOWCIAL feed' }),
      );
      expect(window.location.pathname).toBe('/home');
      expect(
        await screen.findByRole('heading', { name: /Hi, Sam/ }),
      ).toBeTruthy();
    },
  );

  it.each([
    [404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.'],
    [401, 'UNAUTHORIZED', 'Your session has expired. Please log in again.'],
  ])(
    'handles organization read errors with status %s',
    async (status, code, message) => {
      restore();
      window.history.replaceState(null, '', organizationPath);
      vi.mocked(fetch)
        .mockResolvedValueOnce(json(profile))
        .mockResolvedValueOnce(json({ code }, status));
      render(<App />);
      await screen.findByText(message);
      expect(window.location.pathname).toBe(
        status === 401 ? '/login' : organizationPath,
      );
      expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
    },
  );

  it.each(['STANDARD', 'ADMIN', 'ORGANIZATION'])(
    'shows the direct-link profile read-only for %s without ownership',
    async (role) => {
      restore();
      window.history.replaceState(null, '', organizationPath);
      vi.mocked(fetch)
        .mockResolvedValueOnce(
          json({
            ...profile,
            role,
            organizationId: role === 'ADMIN' ? null : id,
            organizationRole: role === 'ADMIN' ? null : 'ADMIN',
          }),
        )
        .mockResolvedValueOnce(json(organization));
      render(<App />);
      await screen.findByRole('heading', { name: organization.name });
      expect(screen.getByText('Verified')).toBeTruthy();
      expect(
        screen.getByRole('link', { name: 'example.org' }).getAttribute('href'),
      ).toBe(organization.website);
      expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
    },
  );

  it.each(['OWNER', 'ADMIN'])(
    'opens My organization and saves only changed fields as %s with the current token',
    async (organizationRole) => {
      restore();
      window.history.replaceState(null, '', '/profile');
      vi.mocked(fetch).mockImplementation(async (url, options) => {
        if (url === '/api/users/me')
          return json({ ...profile, organizationId, organizationRole });
        if (url === feedPath) return json(emptyFeed);
        if (url === opportunityPath) return json(emptyOpportunities);
        if (url === '/api/organizations/me/hours?page=0&size=1')
          return json({ ...emptyOpportunities, size: 1 });
        if (url === `/api${organizationPath}`)
          return json(
            options?.method === 'PATCH'
              ? { ...organization, website: null }
              : organization,
          );
        throw new Error('Unexpected request');
      });
      render(<App />);
      await screen.findByText('You haven’t posted yet.');
      await userEvent.click(
        await screen.findByRole('link', { name: organization.name }),
      );
      expect(window.location.pathname).toBe(organizationPath);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Edit profile' }),
      );
      await userEvent.clear(screen.getByLabelText('Website'));
      await userEvent.click(
        screen.getByRole('button', { name: 'Save changes' }),
      );
      expect(
        await screen.findByText('Organization profile updated.'),
      ).toBeTruthy();
      expect(screen.getByText('No website listed.')).toBeTruthy();
      expect(fetch).toHaveBeenLastCalledWith(
        `/api${organizationPath}`,
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ website: null }),
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
        }),
      );
    },
  );

  it('creates an organization from Account details and opens it with owner controls', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json(emptyFeed))
      .mockResolvedValueOnce(
        json({ organization, ownerId: id, organizationRole: 'OWNER' }, 201),
      )
      .mockResolvedValueOnce(
        json({ ...profile, organizationId, organizationRole: 'OWNER' }),
      )
      .mockResolvedValueOnce(json(organization));
    render(<App />);
    await screen.findByText('You haven’t posted yet.');
    const details = await screen.findByRole('region', {
      name: 'Account details',
    });
    expect(within(details).getByText('My organization')).toBeTruthy();
    await userEvent.click(
      within(details).getByRole('button', { name: 'Create organization' }),
    );
    const dialog = within(
      screen.getByRole('dialog', { name: 'Create organization' }),
    );
    await userEvent.type(
      dialog.getByLabelText(/Organization name/),
      organization.name,
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Create organization' }),
    );
    await screen.findByRole('button', { name: 'Edit profile' });
    expect(window.location.pathname).toBe(organizationPath);
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      '/api/organizations',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          name: organization.name,
          description: null,
          website: null,
        }),
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      4,
      '/api/users/me',
      expect.anything(),
    );
  });

  it('refreshes the linked organization after a creation conflict without posting twice', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json(emptyFeed))
      .mockResolvedValueOnce(json({ code: 'MEMBERSHIP_CONFLICT' }, 409))
      .mockResolvedValueOnce(
        json({ ...profile, organizationId, organizationRole: 'OWNER' }),
      )
      .mockResolvedValueOnce(json(organization));
    render(<App />);
    await screen.findByText('You haven’t posted yet.');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Create organization' }),
    );
    const dialog = within(
      screen.getByRole('dialog', { name: 'Create organization' }),
    );
    await userEvent.type(
      dialog.getByLabelText(/Organization name/),
      organization.name,
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Create organization' }),
    );
    expect((await dialog.findByRole('alert')).textContent).toContain(
      'already linked',
    );
    await userEvent.click(
      dialog.getByRole('button', { name: 'Refresh profile' }),
    );
    await screen.findByRole('link', { name: organization.name });
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, options]) => options?.method === 'POST'),
    ).toHaveLength(1);
  });

  it('keeps the draft after a failed save and hides editing when permission is denied', async () => {
    restore();
    window.history.replaceState(null, '', organizationPath);
    let saves = 0;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me')
        return json({ ...profile, organizationId, organizationRole: 'OWNER' });
      if (url === opportunityPath) return json(emptyOpportunities);
      if (url === '/api/organizations/me/hours?page=0&size=1')
        return json({ ...emptyOpportunities, size: 1 });
      if (url === `/api${organizationPath}`) {
        if (options?.method !== 'PATCH') return json(organization);
        return ++saves === 1
          ? json({ code: 'ORGANIZATION_UNAVAILABLE' }, 503)
          : json({ code: 'FORBIDDEN' }, 403);
      }
      throw new Error('Unexpected request');
    });
    render(<App />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit profile' }),
    );
    const name = screen.getByLabelText<HTMLInputElement>('Organization name');
    await userEvent.clear(name);
    await userEvent.type(name, 'New name');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/save could not be confirmed/);
    expect(name.value).toBe('New name');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/do not have permission/);
    expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
    expect(
      screen.getByRole('heading', { name: organization.name }),
    ).toBeTruthy();
  });

  it('preserves an organization deep link through sign-in', async () => {
    window.history.replaceState(null, '', organizationPath);
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(result()))
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json(organization));
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('heading', { name: organization.name });
    expect(window.location.pathname).toBe(organizationPath);
  });
});

describe('editing organization admins', () => {
  const adminsPath = '/api/organizations/me/admins';
  const address = 'Mike@Example.test';
  const owner = {
    id,
    firstName: 'Sam',
    lastName: 'Example',
    organizationRole: 'OWNER',
  };
  const admin = {
    id: '3a5b0fd2-7d4a-4bd9-8d71-dca84dd08792',
    firstName: 'Mike',
    lastName: 'Example',
    organizationRole: 'ADMIN',
  };

  function openOrganization({
    association = { organizationId, organizationRole: 'OWNER' },
    loadTeam = () => json([owner, admin]),
  }: {
    association?: {
      organizationId: string | null;
      organizationRole: 'OWNER' | 'ADMIN' | null;
    };
    loadTeam?: () => Response | Promise<Response>;
  } = {}) {
    restore();
    window.history.replaceState(null, '', organizationPath);
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (url === '/api/users/me') return json({ ...profile, ...association });
      if (url === `/api${organizationPath}`) return json(organization);
      if (url === opportunityPath) return json(emptyOpportunities);
      if (url === adminsPath && !init?.method) return loadTeam();
      throw new Error('Unexpected request');
    });
    render(<App />);
  }

  async function openDialog() {
    const trigger = await screen.findByRole('button', { name: 'Edit admins' });
    await userEvent.click(trigger);
    const dialog = within(screen.getByRole('dialog', { name: 'Edit admins' }));
    const email = dialog.getByRole('textbox', {
      name: 'Email address',
    }) as HTMLInputElement;
    expect(document.activeElement).toBe(email);
    return { dialog, email, trigger };
  }

  it.each([
    { organizationId, organizationRole: 'ADMIN' as const },
    { organizationId: id, organizationRole: 'OWNER' as const },
    { organizationId: null, organizationRole: null },
  ])(
    'hides the editor for $organizationRole on $organizationId',
    async (association) => {
      openOrganization({ association });
      await screen.findByRole('heading', { name: organization.name });
      expect(screen.queryByRole('button', { name: 'Edit admins' })).toBeNull();
      expect(fetch).not.toHaveBeenCalledWith(adminsPath, expect.anything());
    },
  );

  it('shows loading, retries a list error, and treats an owner-only list as empty', async () => {
    let complete!: (response: Response) => void;
    const firstLoad = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const loadTeam = vi.fn((): Response | Promise<Response> => json([owner]));
    loadTeam.mockReturnValueOnce(firstLoad);
    openOrganization({ loadTeam });
    const { dialog, trigger } = await openDialog();
    expect(dialog.getByText('Loading admins…')).toBeTruthy();
    complete(json({ code: 'ORGANIZATION_UNAVAILABLE' }, 503));
    await userEvent.click(
      await dialog.findByRole('button', { name: 'Try again' }),
    );
    await dialog.findByText('No admins yet.');
    expect(dialog.queryByText('Sam Example')).toBeNull();
    expect(
      dialog.queryByRole('button', { name: 'Remove Sam Example' }),
    ).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      adminsPath,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    fireEvent(
      screen.getByRole('dialog'),
      new Event('cancel', { cancelable: true }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('shows admin emails and profile photos with a fallback for missing or broken photos', async () => {
    const avatarUrl = 'https://example.test/mike.png';
    openOrganization({
      loadTeam: () =>
        json([
          owner,
          { ...admin, email: address, avatarUrl },
          {
            ...admin,
            id: 'a3a824ed-5f24-46f8-8bdb-4c3b138fc0db',
            firstName: 'Alex',
            email: 'alex@example.test',
          },
        ]),
    });
    const { dialog } = await openDialog();
    const mike = (await dialog.findByText(address)).closest('li')!;
    const alex = dialog.getByText('alex@example.test').closest('li')!;
    const photo = mike.querySelector('img')!;
    expect(photo.getAttribute('src')).toBe(avatarUrl);
    expect(alex.querySelector('.organization-admin-avatar svg')).toBeTruthy();
    fireEvent.error(photo);
    expect(mike.querySelector('img')).toBeNull();
    expect(mike.querySelector('.organization-admin-avatar svg')).toBeTruthy();
  });

  it('submits one exact email, prevents duplicate requests, and refreshes after 204', async () => {
    const loadTeam = vi.fn(() => json([owner, admin]));
    loadTeam.mockReturnValueOnce(json([owner]));
    openOrganization({ loadTeam });
    const { dialog, email, trigger } = await openDialog();
    await dialog.findByText('No admins yet.');
    let complete!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    vi.mocked(fetch).mockReturnValueOnce(response);
    await userEvent.type(email, address);
    const form = email.closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(
          ([url, init]) => url === adminsPath && init?.method === 'POST',
        ),
    ).toHaveLength(1);
    expect(fetch).toHaveBeenLastCalledWith(
      adminsPath,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: address }),
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(
      (dialog.getByRole('button', { name: 'Done' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    complete(new Response(null, { status: 204 }));
    await dialog.findByText('Admin added.');
    await dialog.findByRole('button', { name: 'Remove Mike Example' });
    expect(email.value).toBe('');
    expect(loadTeam).toHaveBeenCalledTimes(2);
    await userEvent.click(dialog.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('rejects multiple addresses without submitting', async () => {
    openOrganization();
    const { dialog, email } = await openDialog();
    await dialog.findByText('Mike Example');
    await userEvent.type(email, `${address}, other@example.test`);
    await userEvent.click(dialog.getByRole('button', { name: 'Add admin' }));
    expect(dialog.getByRole('alert').textContent).toContain(
      'Enter one email address',
    );
    expect(fetch).not.toHaveBeenCalledWith(
      adminsPath,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('keeps the email editable on a generic membership conflict', async () => {
    openOrganization();
    const { dialog, email } = await openDialog();
    await dialog.findByText('Mike Example');
    vi.mocked(fetch).mockResolvedValueOnce(
      json({ code: 'MEMBERSHIP_CONFLICT' }, 409),
    );
    await userEvent.type(email, address);
    await userEvent.click(dialog.getByRole('button', { name: 'Add admin' }));
    expect((await dialog.findByRole('alert')).textContent).toBe(
      'This account couldn’t be added. Check the email and try again.',
    );
    expect(email.value).toBe(address);
    expect(dialog.queryByText('Admin added.')).toBeNull();
  });

  it('confirms removal by ID, supports cancellation, and refreshes after removal', async () => {
    const loadTeam = vi.fn(() => json([owner]));
    loadTeam.mockReturnValueOnce(json([owner, admin]));
    openOrganization({ loadTeam });
    const { dialog } = await openDialog();
    const remove = await dialog.findByRole('button', {
      name: 'Remove Mike Example',
    });
    await userEvent.click(remove);
    await dialog.findByText(
      'Remove Mike Example? Their admin access ends immediately.',
    );
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    await userEvent.click(cancel);
    await waitFor(() => expect(document.activeElement).toBe(remove));
    expect(fetch).not.toHaveBeenCalledWith(
      `${adminsPath}/${admin.id}`,
      expect.anything(),
    );

    await userEvent.click(remove);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await userEvent.click(dialog.getByRole('button', { name: 'Remove admin' }));
    await dialog.findByText('Admin removed.');
    await dialog.findByText('No admins yet.');
    expect(fetch).toHaveBeenCalledWith(
      `${adminsPath}/${admin.id}`,
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    expect(loadTeam).toHaveBeenCalledTimes(2);
  });

  it.each([
    [404, 'ADMIN_NOT_FOUND', 'This admin is no longer available.'],
    [
      503,
      'ORGANIZATION_UNAVAILABLE',
      'The removal couldn’t be confirmed. Check the list before trying again.',
    ],
  ])(
    'reconciles the roster after removal returns %s without retrying the write',
    async (status, code, message) => {
      const loadTeam = vi.fn(() => json([owner]));
      loadTeam.mockReturnValueOnce(json([owner, admin]));
      openOrganization({ loadTeam });
      const { dialog } = await openDialog();
      await userEvent.click(
        await dialog.findByRole('button', { name: 'Remove Mike Example' }),
      );
      vi.mocked(fetch).mockResolvedValueOnce(json({ code }, status));
      await userEvent.click(
        dialog.getByRole('button', { name: 'Remove admin' }),
      );
      await dialog.findByText(message);
      await dialog.findByText('No admins yet.');
      expect(
        vi
          .mocked(fetch)
          .mock.calls.filter(([, init]) => init?.method === 'DELETE'),
      ).toHaveLength(1);
      expect(dialog.queryByText('Admin removed.')).toBeNull();
    },
  );

  it('keeps confirmed mutation feedback if reloading the list fails', async () => {
    const loadTeam = vi.fn(() =>
      json({ code: 'ORGANIZATION_UNAVAILABLE' }, 503),
    );
    loadTeam.mockReturnValueOnce(json([owner]));
    openOrganization({ loadTeam });
    const { dialog, email } = await openDialog();
    await dialog.findByText('No admins yet.');
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await userEvent.type(email, address);
    await userEvent.click(dialog.getByRole('button', { name: 'Add admin' }));
    await dialog.findByText('The admin list couldn’t be loaded.');
    expect(dialog.getByText('Admin added.')).toBeTruthy();
  });

  it('hides the editor when the server denies mutation', async () => {
    openOrganization();
    const { dialog, email } = await openDialog();
    await dialog.findByText('Mike Example');
    vi.mocked(fetch).mockResolvedValueOnce(json({ code: 'FORBIDDEN' }, 403));
    await userEvent.type(email, address);
    await userEvent.click(dialog.getByRole('button', { name: 'Add admin' }));
    await screen.findByText(
      'You do not have permission to edit organization admins.',
    );
    expect(screen.queryByRole('button', { name: 'Edit admins' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('organization opportunities', () => {
  const start = '2099-01-15T10:00';
  const end = '2099-01-15T12:00';
  const opportunity = {
    id: '3a5b0fd2-7d4a-4bd9-8d71-dca84dd08792',
    organizationId,
    creatorId: id,
    createdAt: organization.createdAt,
    title: 'Garden workday',
    description: 'Help prepare garden beds.',
    location: 'Atlanta, GA',
    eventStart: new Date(start).toISOString(),
    eventEnd: new Date(end).toISOString(),
    imageUrl: null,
    registrationType: 'EXTERNAL',
    registrationUrl: 'https://example.org/register',
  };
  const internalOpportunity = {
    ...opportunity,
    registrationType: 'INTERNAL',
    registrationUrl: null,
  };
  const registrationPath = `/api/opportunities/${opportunity.id}/registrations/me`;
  const registration = {
    id: 'dde615fc-81f4-44f9-b4d1-5176bc6e4a41',
    registeredAt: organization.createdAt,
  };

  it('shows global events for a volunteer without an organization and opens details with the appropriate registration action on Home', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const external = {
      ...opportunity,
      id: 'external-event',
      organizationId: 'ebfb12e2-f2f9-49be-81cf-796efae1f7c7',
      organizationName: 'Atlanta Garden Network',
      title: 'Native Planting Day',
    };
    const internal = {
      ...internalOpportunity,
      imageUrl: 'https://example.org/garden.jpg',
      organizationName: 'Atlanta Park Stewards',
    };
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me') return json(profile);
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === globalOpportunityPath)
        return json({ ...emptyOpportunities, items: [internal, external] });
      if (url === registrationPath) {
        if (options?.method === 'POST')
          return json(
            { ...registration, eventId: internal.id, userId: id },
            201,
          );
        return json({
          eventId: internal.id,
          registered: false,
          registration: null,
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    render(<App />);
    const column = within(
      await screen.findByRole('region', { name: 'Upcoming opportunities' }),
    );
    const organizer = await column.findByRole('link', {
      name: 'Atlanta Garden Network',
    });
    expect(organizer.getAttribute('href')).toBe(
      `/organizations/${external.organizationId}`,
    );
    const open = await column.findByRole('button', {
      name: `Take a look at ${internal.title}`,
    });
    expect(
      open.closest('article')?.querySelector('img')?.getAttribute('src'),
    ).toBe(internal.imageUrl);
    expect(open.closest('article')?.querySelector('time')?.dateTime).toBe(
      internal.eventStart,
    );
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => url === registrationPath),
    ).toBe(false);
    await userEvent.click(open);
    const details = within(
      screen.getByRole('dialog', { name: internal.title }),
    );
    expect(details.getByText(internal.description)).toBeTruthy();
    await userEvent.click(
      await details.findByRole('button', { name: 'Register' }),
    );
    await details.findByRole('button', { name: 'Cancel registration' });
    await userEvent.click(
      details.getByRole('button', { name: 'Close event details' }),
    );
    await waitFor(() => expect(document.activeElement).toBe(open));

    await userEvent.click(
      column.getByRole('button', { name: `Take a look at ${external.title}` }),
    );
    const externalDetails = within(
      screen.getByRole('dialog', { name: external.title }),
    );
    expect(
      externalDetails
        .getByRole('link', { name: 'Register on example.org' })
        .getAttribute('href'),
    ).toBe(external.registrationUrl);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) =>
          String(url).endsWith('/registrations/me'),
        ),
    ).toHaveLength(2);
  });

  it('applies interest and date filters on the server, resets pagination and clears filters', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const interestId = '28c47059-08bf-421b-843e-4ce33c79b665';
    vi.mocked(loadInterestCatalog).mockResolvedValue([
      { id: interestId, name: 'Food Access' },
    ]);
    const globalEvent = { ...opportunity, organizationName: organization.name };
    const pageOne = '/api/opportunities?page=1&size=20';
    const today = Date.parse(new Date().toISOString().slice(0, 10));
    const dateAt = (day: number) =>
      new Date(today + day * 86_400_000).toISOString().slice(0, 10);
    const filtered = `${globalOpportunityPath}&startDate=${dateAt(3)}&endDate=${dateAt(12)}&interestIds=${interestId}&sort=recommended`;
    const withoutEnd = `${globalOpportunityPath}&startDate=${dateAt(3)}&interestIds=${interestId}&sort=recommended`;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === globalOpportunityPath)
        return json({
          ...emptyOpportunities,
          items: [globalEvent],
          hasNext: true,
        });
      if (url === pageOne)
        return json({
          ...emptyOpportunities,
          page: 1,
          items: [{ ...globalEvent, title: 'Later workday' }],
        });
      if (url === filtered || url === withoutEnd)
        return json(emptyOpportunities);
      throw new Error(`Unexpected URL ${url}`);
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole('heading', { name: globalEvent.title });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: 'Later workday' });
    await user.click(screen.getByRole('button', { name: 'Filter & sort' }));
    const panel = within(screen.getByRole('dialog', { name: 'Filter & sort' }));
    await user.click(
      await panel.findByRole('checkbox', { name: 'Food Access' }),
    );
    await user.selectOptions(
      panel.getByRole('combobox', { name: 'Sort by' }),
      'recommended',
    );
    expect(panel.queryByRole('slider')).toBeNull();
    await user.click(panel.getByRole('checkbox', { name: 'Any date' }));
    const from = panel.getByRole('slider', { name: 'From date' });
    const to = panel.getByRole('slider', { name: 'To date' });
    fireEvent.change(from, { target: { value: '3' } });
    fireEvent.change(to, { target: { value: '12' } });
    fireEvent.change(from, { target: { value: '20' } });
    expect((from as HTMLInputElement).value).toBe('12');
    fireEvent.change(from, { target: { value: '3' } });
    await user.click(panel.getByRole('button', { name: 'Apply' }));
    await screen.findByText('No upcoming opportunities match your filters.');
    expect(fetch).toHaveBeenCalledWith(
      filtered,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    const active = screen.getByRole('button', {
      name: 'Filter & sort (active)',
    });
    await waitFor(() => expect(document.activeElement).toBe(active));
    await user.click(active);
    expect(
      (
        await screen.findByRole<HTMLInputElement>('checkbox', {
          name: 'Food Access',
        })
      ).checked,
    ).toBe(true);
    const reopenedTo = screen.getByRole('slider', { name: 'To date' });
    fireEvent.change(reopenedTo, { target: { value: '91' } });
    expect(reopenedTo.getAttribute('aria-valuetext')).toBe('No end date');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(withoutEnd, expect.anything()),
    );
    await user.click(
      screen.getByRole('button', { name: 'Filter & sort (active)' }),
    );
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    await screen.findByRole('heading', { name: globalEvent.title });
    expect(screen.getByRole('button', { name: 'Filter & sort' })).toBeTruthy();
  });

  it('starts with soonest events and requests recommended order from page zero', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const soonest = { ...opportunity, organizationName: organization.name };
    const recommended = { ...soonest, title: 'Recommended workday' };
    const recommendedPath = `${globalOpportunityPath}&sort=recommended`;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === globalOpportunityPath)
        return json({ ...emptyOpportunities, items: [soonest], hasNext: true });
      if (url === '/api/opportunities?page=1&size=20')
        return json({
          ...emptyOpportunities,
          page: 1,
          items: [{ ...soonest, title: 'Second page' }],
        });
      if (url === recommendedPath)
        return json({ ...emptyOpportunities, items: [recommended] });
      throw new Error(`Unexpected URL ${url}`);
    });

    const user = userEvent.setup();
    render(<App />);
    const column = within(
      await screen.findByRole('region', { name: 'Upcoming opportunities' }),
    );
    await column.findByRole('heading', { name: soonest.title });
    expect(column.queryByRole('combobox')).toBeNull();
    await user.click(column.getByRole('button', { name: 'Next' }));
    await column.findByRole('heading', { name: 'Second page' });
    await user.click(column.getByRole('button', { name: 'Filter & sort' }));
    const panel = within(screen.getByRole('dialog', { name: 'Filter & sort' }));
    const sort = panel.getByRole<HTMLSelectElement>('combobox', {
      name: 'Sort by',
    });
    expect(sort.value).toBe('soonest');
    await user.selectOptions(sort, 'recommended');
    expect(fetch).not.toHaveBeenCalledWith(recommendedPath, expect.anything());
    await user.click(panel.getByRole('button', { name: 'Apply' }));
    await column.findByRole('heading', { name: recommended.title });
    expect(fetch).toHaveBeenCalledWith(recommendedPath, expect.anything());

    const active = column.getByRole('button', {
      name: 'Filter & sort (active)',
    });
    await user.click(active);
    const reopened = within(
      screen.getByRole('dialog', { name: 'Filter & sort' }),
    );
    await user.selectOptions(
      reopened.getByRole('combobox', { name: 'Sort by' }),
      'soonest',
    );
    await user.click(
      reopened.getByRole('button', { name: 'Close filter and sort' }),
    );
    expect(
      column.getByRole('heading', { name: recommended.title }),
    ).toBeTruthy();
    await user.click(active);
    const persisted = within(
      screen.getByRole('dialog', { name: 'Filter & sort' }),
    );
    expect(persisted.getByRole('combobox', { name: 'Sort by' })).toHaveProperty(
      'value',
      'recommended',
    );
    await user.selectOptions(
      persisted.getByRole('combobox', { name: 'Sort by' }),
      'soonest',
    );
    await user.click(persisted.getByRole('button', { name: 'Apply' }));
    await column.findByRole('heading', { name: soonest.title });
  });

  it('preloads interests and waits to open filters until the first request settles', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    let finish!: (
      items: Awaited<ReturnType<typeof loadInterestCatalog>>,
    ) => void;
    vi.mocked(loadInterestCatalog).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    const user = userEvent.setup();
    render(<App />);
    const button = await screen.findByRole('button', { name: 'Filter & sort' });
    await waitFor(() => expect(loadInterestCatalog).toHaveBeenCalledTimes(1));
    await user.click(button);
    expect(screen.getByRole('button', { name: 'Loading filters…' })).toBe(
      button,
    );
    expect(screen.queryByRole('dialog', { name: 'Filter & sort' })).toBeNull();

    await act(async () =>
      finish([
        { id: '28c47059-08bf-421b-843e-4ce33c79b665', name: 'Food Access' },
      ]),
    );
    const panel = within(
      await screen.findByRole('dialog', { name: 'Filter & sort' }),
    );
    expect(panel.getByRole('checkbox', { name: 'Food Access' })).toBeTruthy();
    await user.click(
      panel.getByRole('button', { name: 'Close filter and sort' }),
    );
    await user.click(button);
    expect(
      await screen.findByRole('checkbox', { name: 'Food Access' }),
    ).toBeTruthy();
    expect(loadInterestCatalog).toHaveBeenCalledTimes(1);
  });

  it('fetches the newly published event when its organizer returns to Home', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    let published = false;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me')
        return json({ ...profile, organizationId, organizationRole: 'OWNER' });
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === `/api${organizationPath}`) return json(organization);
      if (url === globalOpportunityPath)
        return json({
          ...emptyOpportunities,
          items: published
            ? [{ ...internalOpportunity, organizationName: organization.name }]
            : [],
        });
      if (url === opportunityPath)
        return json({
          ...emptyOpportunities,
          items: published ? [internalOpportunity] : [],
        });
      if (url === '/api/organizations/me/opportunities') {
        published = true;
        return json(internalOpportunity, 201);
      }
      if (url === registrationPath)
        return json({
          eventId: opportunity.id,
          registered: false,
          registration: null,
        });
      throw new Error(`Unexpected URL ${url}`);
    });
    render(<App />);
    await screen.findByText('No upcoming opportunities yet.');
    act(() => {
      window.history.pushState(null, '', organizationPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Publish opportunity' }),
    );
    const dialog = within(
      screen.getByRole('dialog', { name: 'Publish opportunity' }),
    );
    await userEvent.type(
      dialog.getByLabelText('Title'),
      internalOpportunity.title,
    );
    await userEvent.type(
      dialog.getByLabelText('Description'),
      internalOpportunity.description,
    );
    await userEvent.type(
      dialog.getByLabelText('Location'),
      internalOpportunity.location,
    );
    fireEvent.change(dialog.getByLabelText('Start date and time'), {
      target: { value: start },
    });
    fireEvent.change(dialog.getByLabelText('End date and time'), {
      target: { value: end },
    });
    await userEvent.click(
      dialog.getByRole('button', { name: 'Publish opportunity' }),
    );
    await screen.findByText('Opportunity published.');
    await userEvent.click(screen.getByRole('link', { name: 'Feed' }));
    const column = within(
      await screen.findByRole('region', { name: 'Upcoming opportunities' }),
    );
    expect(
      await column.findByRole('heading', { name: internalOpportunity.title }),
    ).toBeTruthy();
  });

  it.each([false, true])(
    'registers, restores the RSVP, and cancels for an account with owner access %s',
    async (owner) => {
      restore();
      window.history.replaceState(null, '', organizationPath);
      let registered = false;
      vi.mocked(fetch).mockImplementation(async (url, options) => {
        if (url === '/api/users/me')
          return json(
            owner
              ? { ...profile, organizationId, organizationRole: 'OWNER' }
              : profile,
          );
        if (url === opportunityPath)
          return json({ ...emptyOpportunities, items: [internalOpportunity] });
        if (url === registrationPath) {
          if (options?.method === 'POST') {
            registered = true;
            return json(
              { ...registration, eventId: opportunity.id, userId: id },
              201,
            );
          }
          if (options?.method === 'DELETE') {
            registered = false;
            return new Response(null, { status: 204 });
          }
          return json({
            eventId: opportunity.id,
            registered,
            registration: registered ? registration : null,
          });
        }
        return json(organization);
      });

      const view = render(<App />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Register' }),
      );
      await screen.findByText('Registered');
      expect(fetch).toHaveBeenLastCalledWith(
        registrationPath,
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer access-token',
            Accept: 'application/json',
          },
        }),
      );
      expect(vi.mocked(fetch).mock.lastCall?.[1]?.body).toBeUndefined();

      view.unmount();
      render(<App />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Cancel registration' }),
      );
      await screen.findByRole('button', { name: 'Register' });
      expect(fetch).toHaveBeenLastCalledWith(
        registrationPath,
        expect.objectContaining({ method: 'DELETE' }),
      );
      expect(screen.queryByText('Registered')).toBeNull();
    },
  );

  it('reloads status when a competing request has already registered the user', async () => {
    restore();
    window.history.replaceState(null, '', organizationPath);
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json(organization))
      .mockResolvedValueOnce(
        json({ ...emptyOpportunities, items: [internalOpportunity] }),
      )
      .mockResolvedValueOnce(
        json({
          eventId: opportunity.id,
          registered: false,
          registration: null,
        }),
      )
      .mockResolvedValueOnce(json({ code: 'ALREADY_REGISTERED' }, 409))
      .mockResolvedValueOnce(
        json({ eventId: opportunity.id, registered: true, registration }),
      );
    render(<App />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Register' }),
    );
    await screen.findByText('Registered');
    expect(fetch).toHaveBeenLastCalledWith(
      registrationPath,
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['OWNER', 'ADMIN'])(
    'publishes as %s and loads the saved opportunity again after reload',
    async (organizationRole) => {
      restore();
      window.history.replaceState(null, '', organizationPath);
      let published = false;
      vi.mocked(fetch).mockImplementation(async (url, options) => {
        if (url === '/api/users/me') {
          return json({ ...profile, organizationId, organizationRole });
        }
        if (url === opportunityPath) {
          return json({
            ...emptyOpportunities,
            items: published ? [opportunity] : [],
          });
        }
        if (options?.method === 'POST') {
          published = true;
          return json(opportunity, 201);
        }
        return json(organization);
      });
      const view = render(<App />);
      await screen.findByText('No upcoming opportunities yet.');
      await userEvent.click(
        screen.getByRole('button', { name: 'Publish opportunity' }),
      );
      const dialog = within(
        screen.getByRole('dialog', { name: 'Publish opportunity' }),
      );
      expect(
        dialog.getByRole<HTMLInputElement>('radio', { name: 'Internal' })
          .checked,
      ).toBe(true);
      expect(dialog.queryByLabelText('Registration URL')).toBeNull();
      await userEvent.click(dialog.getByRole('radio', { name: 'External' }));
      await userEvent.type(
        dialog.getByLabelText('Registration URL'),
        opportunity.registrationUrl,
      );
      await userEvent.type(dialog.getByLabelText('Title'), opportunity.title);
      await userEvent.type(
        dialog.getByLabelText('Description'),
        opportunity.description,
      );
      await userEvent.type(
        dialog.getByLabelText('Location'),
        opportunity.location,
      );
      fireEvent.change(dialog.getByLabelText('Start date and time'), {
        target: { value: start },
      });
      fireEvent.change(dialog.getByLabelText('End date and time'), {
        target: { value: end },
      });
      await userEvent.click(
        dialog.getByRole('button', { name: 'Publish opportunity' }),
      );
      await screen.findByText('Opportunity published.');
      expect(
        (
          await screen.findByRole('link', { name: 'Register on example.org' })
        ).getAttribute('href'),
      ).toBe(opportunity.registrationUrl);
      expect(fetch).toHaveBeenCalledWith(
        '/api/organizations/me/opportunities',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
          body: JSON.stringify({
            title: opportunity.title,
            description: opportunity.description,
            location: opportunity.location,
            eventStart: opportunity.eventStart,
            eventEnd: opportunity.eventEnd,
            imageUrl: null,
            registrationType: 'EXTERNAL',
            registrationUrl: opportunity.registrationUrl,
          }),
        }),
      );
      view.unmount();
      render(<App />);
      await screen.findByRole('heading', { name: opportunity.title });
      expect(
        vi.mocked(fetch).mock.calls.filter(([url]) => url === opportunityPath),
      ).toHaveLength(3);
    },
  );

  it.each([
    {
      status: 503,
      code: 'STORAGE_UNAVAILABLE',
      message: 'Photo upload is temporarily unavailable',
    },
    {
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'This server doesn’t support opportunity photo uploads yet',
    },
    {
      status: 0,
      code: '',
      message: 'We couldn’t tell whether the opportunity was published',
    },
  ])(
    'keeps the photo and event draft retryable after a publish failure ($status)',
    async ({ status, code, message }) => {
      restore();
      window.history.replaceState(null, '', organizationPath);
      const preview = 'blob:test-event-photo';
      const revoke = vi.fn();
      vi.stubGlobal(
        'URL',
        class extends URL {
          static createObjectURL = vi.fn(() => preview);
          static revokeObjectURL = revoke;
        },
      );
      const publishedOpportunity = {
        ...opportunity,
        imageUrl:
          'event-images/events/1f003549-1929-4dca-ae7e-7a8ba24051cb.png',
      };
      const imagePath = `/api/opportunities/${opportunity.id}/image`;
      const uploads: FormData[] = [];
      vi.mocked(fetch).mockImplementation(async (url, options) => {
        if (url === '/api/users/me')
          return json({
            ...profile,
            organizationId,
            organizationRole: 'OWNER',
          });
        if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
        if (url === globalOpportunityPath)
          return json({
            ...emptyOpportunities,
            items:
              uploads.length === 2
                ? [
                    {
                      ...publishedOpportunity,
                      organizationName: organization.name,
                    },
                  ]
                : [],
          });
        if (url === opportunityPath)
          return json({
            ...emptyOpportunities,
            items: uploads.length === 2 ? [publishedOpportunity] : [],
          });
        if (url === imagePath)
          return new Response(new Blob(['photo'], { type: 'image/png' }), {
            headers: { 'Content-Type': 'image/png' },
          });
        if (options?.method === 'POST' && options.body instanceof FormData) {
          uploads.push(options.body);
          if (uploads.length === 1) {
            if (status === 0) throw new TypeError('Failed to fetch');
            return json({ code }, status);
          }
          return json(publishedOpportunity, 201);
        }
        return json(organization);
      });

      const user = userEvent.setup();
      render(<App />);
      await screen.findByText('No upcoming opportunities yet.');
      await user.click(
        screen.getByRole('button', { name: 'Publish opportunity' }),
      );
      const dialog = within(
        screen.getByRole('dialog', { name: 'Publish opportunity' }),
      );
      await user.type(dialog.getByLabelText('Title'), opportunity.title);
      await user.type(
        dialog.getByLabelText('Description'),
        opportunity.description,
      );
      await user.type(dialog.getByLabelText('Location'), opportunity.location);
      await user.click(dialog.getByRole('radio', { name: 'External' }));
      await user.type(
        dialog.getByLabelText('Registration URL'),
        opportunity.registrationUrl,
      );
      fireEvent.change(dialog.getByLabelText('Start date and time'), {
        target: { value: start },
      });
      fireEvent.change(dialog.getByLabelText('End date and time'), {
        target: { value: end },
      });
      const file = new File(['photo'], 'park.png', { type: 'image/png' });
      await user.upload(dialog.getByLabelText('Add photo (optional)'), file);
      expect(
        dialog.getByAltText('Selected event photo preview').getAttribute('src'),
      ).toBe(preview);

      const submit = dialog.getByRole('button', {
        name: 'Publish opportunity',
      });
      await user.click(submit);
      expect((await dialog.findByRole('alert')).textContent).toContain(message);
      expect((submit as HTMLButtonElement).disabled).toBe(false);
      const check = dialog.queryByRole('button', {
        name: 'Check for publication',
      });
      if (status === 0) {
        await user.click(check!);
        expect((await dialog.findByRole('status')).textContent).toContain(
          'No matching opportunity is currently listed',
        );
        expect(uploads).toHaveLength(1);
      } else {
        expect(check).toBeNull();
      }
      expect(dialog.getByLabelText<HTMLInputElement>('Title').value).toBe(
        opportunity.title,
      );
      expect(dialog.getByAltText('Selected event photo preview')).toBeTruthy();
      await user.click(submit);

      await screen.findByText('Opportunity published.');
      await waitFor(() => {
        expect(
          screen
            .getByRole('heading', { name: opportunity.title })
            .closest('li')
            ?.querySelector('img')
            ?.getAttribute('src'),
        ).toBe(preview);
      });
      expect(uploads.map((upload) => upload.get('image'))).toEqual([
        file,
        file,
      ]);
      expect(uploads[1].get('details')).toMatchObject({
        type: 'application/json',
      });
      expect(fetch).toHaveBeenCalledWith(
        imagePath,
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
        }),
      );
      expect(revoke).toHaveBeenCalledWith(preview);

      act(() => {
        window.history.pushState(null, '', '/home');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      const open = await screen.findByRole('button', {
        name: `Take a look at ${opportunity.title}`,
      });
      await waitFor(() => {
        expect(
          open.closest('article')?.querySelector('img')?.getAttribute('src'),
        ).toBe(preview);
      });
      await user.click(open);
      const details = screen.getByRole('dialog', { name: opportunity.title });
      await waitFor(() => {
        expect(details.querySelector('img')?.getAttribute('src')).toBe(preview);
      });
    },
  );

  it('shows a read-only list to a regular user and loads the next page', async () => {
    restore();
    window.history.replaceState(null, '', organizationPath);
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json(organization))
      .mockResolvedValueOnce(
        json({ ...emptyOpportunities, items: [opportunity], hasNext: true }),
      )
      .mockResolvedValueOnce(json({ ...emptyOpportunities, page: 1 }));
    render(<App />);
    await screen.findByRole('heading', { name: opportunity.title });
    expect(
      screen.queryByRole('button', { name: 'Publish opportunity' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2');
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => url === registrationPath),
    ).toBe(false);
    expect(fetch).toHaveBeenLastCalledWith(
      opportunityPath.replace('page=0', 'page=1'),
      expect.anything(),
    );
  });
});

async function fill(mode: 'signup' | 'login' = 'login') {
  const user = userEvent.setup();
  if (mode === 'signup') {
    await user.type(screen.getByLabelText('First name'), 'Sam');
    await user.type(screen.getByLabelText('Last name'), 'Example');
  }
  await user.type(screen.getByLabelText('Email address'), 'sam@example.com');
  await user.type(
    screen.getByLabelText('Password', { exact: true }),
    ' untouched password ',
  );
  return user;
}

beforeEach(() => {
  vi.stubEnv('VITE_API_BASE_URL', '/api');
  vi.mocked(loadVolunteerHours)
    .mockReset()
    .mockResolvedValue({ totalHours: 0, organizations: [] });
  vi.mocked(loadOrganizationHours)
    .mockReset()
    .mockResolvedValue({ totalHours: 0 });
  vi.mocked(loadInterestCatalog).mockReset().mockResolvedValue([]);
  vi.mocked(loadFollowStatus).mockReset().mockResolvedValue(false);
  vi.mocked(updateFollow).mockReset().mockResolvedValue(undefined);
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
  auth.listeners.clear();
  auth.getSession.mockImplementation(async () => ({
    data: {
      session: JSON.parse(localStorage.getItem('sow-auth-session') ?? 'null'),
    },
    error: null,
  }));
  auth.setSession.mockImplementation(async () => {
    restore();
    emit('SIGNED_IN', session());
    return { data: { session: session() }, error: null };
  });
  auth.signOut.mockImplementation(async () => {
    localStorage.removeItem('sow-auth-session');
    emit('SIGNED_OUT', null);
    return { error: null };
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/users/me')) return json(profile);
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url.endsWith('/signup'))
        return json({ status: 'VERIFICATION_REQUIRED' }, 202);
      if (url.endsWith('/verify-email'))
        return json({ status: 'EMAIL_VERIFIED' });
      if (url.endsWith('/resend-verification'))
        return json({ status: 'VERIFICATION_REQUEST_ACCEPTED' }, 202);
      return json(result());
    }),
  );
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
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
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('keeps the landing hero and shows the new collaboration section', async () => {
  render(<App />);

  expect(
    await screen.findByRole('heading', {
      name: 'A Social Platform. A Catalyst for Community Impact',
    }),
  ).toBeTruthy();
  const collaboration = screen.getByRole('region', {
    name: 'Together, We SOW More.',
  });
  expect(
    within(collaboration).getByRole('img', {
      name: /volunteers from several generations/,
    }),
  ).toBeTruthy();
  expect(within(collaboration).getAllByRole('listitem')).toHaveLength(3);
  expect(
    screen.getByRole('link', { name: 'See how it works' }).getAttribute('href'),
  ).toBe('#how-it-works');
  expect(
    screen.queryByRole('heading', { name: 'Find your cause.' }),
  ).toBeNull();
  expect(
    within(screen.getByRole('banner')).queryByRole('link', {
      name: 'SOWCIAL home',
    }),
  ).toBeNull();
  expect(
    within(screen.getByRole('contentinfo')).queryByText(
      'Connect. Serve. Impact.',
    ),
  ).toBeNull();
});

it('shares account branding across distinct login and signup headings', async () => {
  render(<App />);

  await userEvent.click(await screen.findByRole('link', { name: 'Log in' }));
  expect(screen.getByRole('heading', { name: 'Welcome back.' })).toBeTruthy();
  expect(
    screen.getByText('Find your passion. Fuel your Purpose.'),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'SOWCIAL home' })).toBeTruthy();
  expect(
    (await screen.findByLabelText('Email address')).closest(
      '.account-section-with-background',
    ),
  ).toBeTruthy();

  await userEvent.click(screen.getByRole('link', { name: 'Sign up' }));
  expect(
    screen.getByRole('heading', { name: 'Connect + Serve + Impact' }),
  ).toBeTruthy();
  expect(
    screen.getByText('Find your passion. Fuel your Purpose.'),
  ).toBeTruthy();
  expect(screen.getByRole('link', { name: 'SOWCIAL home' })).toBeTruthy();
  expect(
    (await screen.findByLabelText('First name')).closest(
      '.account-section-with-background',
    ),
  ).toBeTruthy();
});

describe('backend account integration', () => {
  it('returns from pending verification to a fresh signup form when correcting details', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('link', { name: 'Join SOWCIAL' }));
    const user = await fill('signup');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Verify your email' });
    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(
      screen.getByRole('link', { name: 'Correct signup details' }),
    );
    await screen.findByRole('heading', { name: 'Connect + Serve + Impact' });
    expect(screen.getByLabelText('First name')).toBeDefined();
    expect(
      (screen.getByLabelText('Password', { exact: true }) as HTMLInputElement)
        .value,
    ).toBe('');
    expect(screen.queryByLabelText('Verification code')).toBeNull();
    expect(window.location.pathname).toBe('/signup');
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/auth/signup');
  });
  it('corrects signup details from standalone verification while preserving the safe return page', async () => {
    const target = '/posts/b6034174-d377-4ad4-b96a-6777660143e6';
    window.history.replaceState(
      null,
      '',
      '/verify-email?' + new URLSearchParams({ next: target }),
    );
    render(<App />);
    await screen.findByRole('heading', { name: 'Verify your email' });
    await userEvent.click(
      screen.getByRole('link', { name: 'Correct signup details' }),
    );
    await screen.findByRole('heading', { name: 'Connect + Serve + Impact' });
    expect(window.location.pathname).toBe('/signup');
    expect(new URLSearchParams(window.location.search).get('next')).toBe(
      target,
    );
    expect(
      (screen.getByLabelText('Password', { exact: true }) as HTMLInputElement)
        .value,
    ).toBe('');
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('opens verification directly after reload and preserves a safe return page', async () => {
    const target = '/posts/b6034174-d377-4ad4-b96a-6777660143e6';
    window.history.replaceState(
      null,
      '',
      '/verify-email?' + new URLSearchParams({ next: target }),
    );
    render(<App />);
    await screen.findByRole('heading', { name: 'Verify your email' });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Email address'), 'sam@example.com');
    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify Email' }));
    await screen.findByRole('heading', { name: 'Email verified' });
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Continue to Login' }));
    expect(window.location.pathname).toBe('/login');
    expect(new URLSearchParams(window.location.search).get('next')).toBe(
      target,
    );
  });
  it('offers verification after a generic credential rejection', async () => {
    window.history.replaceState(null, '', '/login');
    vi.mocked(fetch).mockResolvedValue(
      json({ code: 'INVALID_CREDENTIALS' }, 401),
    );
    render(<App />);
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('alert');
    await user.click(
      screen.getByRole('link', { name: 'Enter or resend a verification code' }),
    );
    await screen.findByRole('heading', { name: 'Verify your email' });
    expect(auth.setSession).not.toHaveBeenCalled();
  });
  it('ignores a late pending signup after navigation cancels its request', async () => {
    window.history.replaceState(null, '', '/signup');
    let resolveSignup: (value: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSignup = resolve;
        }),
    );
    render(<App />);
    const user = await fill('signup');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await user.click(screen.getAllByRole('link', { name: 'Log in' })[0]);
    await act(async () =>
      resolveSignup(json({ status: 'VERIFICATION_REQUIRED' }, 202)),
    );
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(
      screen.queryByRole('heading', { name: 'Verify your email' }),
    ).toBeNull();
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/login');
  });
  it('falls back to verification and password login when completing signup on an older backend', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ status: 'VERIFICATION_REQUIRED' }, 202))
      .mockResolvedValueOnce(json({}, 404));
    const view = render(<App />);
    await userEvent.click(screen.getByRole('link', { name: 'Join SOWCIAL' }));
    const user = await fill('signup');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Verify your email' });
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls[0][0]).toBe('/api/auth/signup');
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({
      email: 'sam@example.com',
      password: ' untouched password ',
      firstName: 'Sam',
      lastName: 'Example',
    });
    await user.type(screen.getByLabelText('Verification code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Verify Email' }));
    await screen.findByText(
      'Your email has been verified. Sign in with the password you chose to continue.',
    );
    expect(calls.slice(1, 3).map(([url]) => url)).toEqual([
      '/api/auth/complete-signup',
      '/api/auth/verify-email',
    ]);
    expect(auth.setSession).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: 'Continue to Login' }));
    await fill();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('heading', { level: 1, name: /Hi, Sam/ });
    expect(auth.setSession).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('sow-auth-session')).not.toContain('password');
    view.unmount();
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: /Hi, Sam/ });
  });

  it('rejects a bad signup code and signs in to Home after a valid code without sending the password again', async () => {
    window.history.replaceState(null, '', '/signup');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ status: 'VERIFICATION_REQUIRED' }, 202))
      .mockResolvedValueOnce(json({ code: 'VERIFICATION_INVALID' }, 400));
    render(<App />);
    const user = await fill('signup');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    const code = await screen.findByLabelText('Verification code');
    expect(auth.setSession).not.toHaveBeenCalled();
    await user.type(code, '000000');
    await user.click(screen.getByRole('button', { name: 'Verify Email' }));
    await screen.findByRole('alert');
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    await user.clear(code);
    await user.type(code, '012345');
    await user.click(screen.getByRole('button', { name: 'Verify Email' }));
    await screen.findByRole('heading', { level: 1, name: /Hi, Sam/ });

    const calls = vi.mocked(fetch).mock.calls;
    const [url, request] = calls[2];
    expect(url).toBe('/api/auth/complete-signup');
    expect(JSON.parse(String(request?.body))).toEqual({
      email: 'sam@example.com',
      code: '012345',
    });
    expect(calls.map(([path]) => path)).toContain('/api/users/me');
    expect(calls.map(([path]) => path)).not.toContain('/api/auth/login');
    expect(auth.setSession).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home');
  });

  it('blocks invalid forms, logs in, and clears access on logout', async () => {
    window.history.replaceState(null, '', '/login');
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(fetch).not.toHaveBeenCalled();
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(
      screen.getByLabelText('Password', { exact: true }).getAttribute('type'),
    ).toBe('text');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('heading', { name: /Hi, Sam/ });
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))).toEqual(
      { email: 'sam@example.com', password: ' untouched password ' },
    );
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    act(() => {
      window.history.replaceState(null, '', '/home');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByRole('heading', { name: 'Welcome back.' });
  });

  it('ignores demo storage and protects a direct home visit', async () => {
    window.history.replaceState(null, '', '/home');
    sessionStorage.setItem(
      'sow-demo-session',
      JSON.stringify({ displayName: 'Fake' }),
    );
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back.' });
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('link', { name: 'SOWCIAL home' }));
    expect(window.location.pathname).toBe('/');
  });

  it.each([
    [401, 'INVALID_CREDENTIALS', 'Invalid email or password.'],
    [429, 'AUTH_RATE_LIMITED', 'Too many attempts.'],
    [
      503,
      'ACCOUNT_PROVISIONING_REQUIRED',
      'Your account setup needs attention.',
    ],
    [
      503,
      'ACCOUNT_PROVISIONING_FAILED',
      'Contact support before signing up again.',
    ],
  ])('handles %s / %s without opening home', async (status, code, message) => {
    window.history.replaceState(null, '', '/login');
    vi.mocked(fetch).mockResolvedValue(
      json({ code, message: 'provider secret' }, status),
    );
    render(<App />);
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    expect(screen.queryByText(/provider secret/)).toBeNull();
    expect(window.location.pathname).toBe('/login');
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText('Password', { exact: true }) as HTMLInputElement)
        .value,
    ).toBe('');
  });

  it('prevents duplicate submission and ignores a response after changing forms', async () => {
    window.history.replaceState(null, '', '/login');
    let resolve!: (value: Response) => void;
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(<App />);
    const user = await fill();
    await user.dblClick(screen.getByRole('button', { name: 'Log in' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByRole('button', { name: 'Logging in…' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Sign up' }));
    await act(async () => resolve(json(result())));
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/signup');
    expect(
      (screen.getByLabelText('Password', { exact: true }) as HTMLInputElement)
        .value,
    ).toBe('');
  });

  it('keeps private content hidden on profile outage and permits retry', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ code: 'ACCOUNT_UNAVAILABLE' }, 503))
      .mockResolvedValue(json(profile));
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'temporarily unavailable',
    );
    expect(screen.queryByRole('region', { name: 'Your community' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: /Hi, Sam/ });
  });

  it('rejects expired tokens and clears stored sessions on a profile 401', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    vi.mocked(fetch).mockResolvedValue(json({ code: 'UNAUTHORIZED' }, 401));
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
  });

  it('reloads the profile using refreshed credentials and responds to provider sign-out', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    render(<App />);
    await screen.findByRole('heading', { name: /Hi, Sam/ });
    act(() =>
      emit('TOKEN_REFRESHED', { ...session(), access_token: 'new-access' }),
    );
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/users/me',
        expect.objectContaining({
          headers: {
            Authorization: 'Bearer new-access',
            Accept: 'application/json',
          },
        }),
      ),
    );
    act(() => emit('SIGNED_OUT', null));
    await screen.findByRole('heading', { name: 'Welcome back.' });
  });

  it('forgets this browser session even if remote logout fails', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    auth.signOut.mockResolvedValue({ error: new Error('network') });
    render(<App />);
    await screen.findByRole('heading', { name: /Hi, Sam/ });
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(
      'could not confirm remote sign-out',
    );
  });

  it('shows empty states for a new account without posts or an organization', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    render(<App />);
    const feed = await screen.findByRole('region', { name: 'Your community' });
    const events = screen.getByRole('region', {
      name: 'Upcoming opportunities',
    });
    expect(await within(feed).findByText(/No posts yet/)).toBeTruthy();
    expect(
      await within(events).findByText('No upcoming opportunities yet.'),
    ).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(
      globalOpportunityPath,
      expect.anything(),
    );
  });
  it('hides content while profile verification is pending and ignores a late profile after logout', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    let resolve!: (value: Response) => void;
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    render(<App />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region', { name: 'Your community' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    await act(async () => resolve(json(profile)));
    expect(screen.queryByRole('region', { name: 'Your community' })).toBeNull();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
  });

  it('expires private UI when automatic refresh cannot replace an expiring session', async () => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/home');
    localStorage.setItem(
      'sow-auth-session',
      JSON.stringify({
        ...session(),
        expires_at: Math.floor(Date.now() / 1000) + 2,
      }),
    );
    await act(async () => {
      render(<App />);
    });
    expect(screen.getByRole('heading', { name: /Hi, Sam/ })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByRole('heading', { name: 'Welcome back.' })).toBeTruthy();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
    vi.useRealTimers();
  });

  it('rejects a profile that belongs to a different UUID', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    vi.mocked(fetch).mockResolvedValue(
      json({ ...profile, id: 'another-user' }),
    );
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(screen.queryByRole('region', { name: 'Your community' })).toBeNull();
    expect(localStorage.getItem('sow-auth-session')).toBeNull();
  });

  it('sanitizes SDK adoption failures without repeating login', async () => {
    window.history.replaceState(null, '', '/login');
    auth.setSession.mockRejectedValue(new Error('provider secret'));
    render(<App />);
    const user = await fill('login');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Please try logging in.',
    );
    expect(screen.queryByText(/provider secret/)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/login');
  });
});

describe('community posts', () => {
  const existing = {
    id: 'existing-post',
    authorId: 'other-account',
    textContent: 'We packed meals for Atlanta neighbors.',
    imageReference: null,
    createdAt: '2026-11-17T00:00:00Z',
    likeCount: 0,
    commentCount: 1,
    liked: false,
    saved: false,
  };
  const created = {
    ...existing,
    id: 'new-post',
    authorId: id,
    textContent: 'I signed up for the park cleanup.',
    commentCount: 0,
  };
  const savedPath = '/api/users/me/saved-posts?page=0&size=100';

  it('shares one authenticated photo across my composer, cards, and comments on every post view', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const avatarPath = '/api/users/me/avatar';
    const avatarUrl = `profile-avatars/avatars/${id}/75ae3610-ac80-4a9b-b393-6f57217f0737.png`;
    const photoSrc = 'blob:my-shared-avatar';
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => photoSrc);
        static revokeObjectURL = revoke;
      },
    );
    const mine = {
      ...created,
      id: 'c597c9f7-4c4f-4c71-83aa-866fa418a5ee',
      commentCount: 2,
      saved: true,
    };
    const ownComment = {
      id: 'my-comment',
      postId: mine.id,
      authorId: id,
      content: 'See you at the park.',
      createdAt: existing.createdAt,
    };
    const otherComment = {
      ...ownComment,
      id: 'other-comment',
      authorId: existing.authorId,
      content: 'I will be there too.',
    };
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json({ ...profile, avatarUrl });
      if (url === avatarPath)
        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'image/png' },
        });
      if (url === feedPath || url === homeFeedPath)
        return json({
          ...emptyFeed,
          items: [mine, existing].map(discoveryPost),
        });
      if (url === savedPath)
        return json({ ...emptyFeed, items: [mine], size: 100 });
      if (url === `/api/posts/${mine.id}`) return json(mine);
      if (url === `/api/posts/${mine.id}/comments?page=0&size=100`)
        return json({
          ...emptyFeed,
          items: [ownComment, otherComment],
          size: 100,
        });
      throw new Error(`Unexpected request: ${url}`);
    });
    const { container } = render(<App />);
    const user = userEvent.setup();
    const postImage = (text: string) =>
      screen
        .getByText(text)
        .closest('article')
        ?.querySelector('.community-avatar img');
    await screen.findByText(mine.textContent);
    await waitFor(() =>
      expect(postImage(mine.textContent)?.getAttribute('src')).toBe(photoSrc),
    );
    expect(
      container
        .querySelector('.composer .community-avatar img')
        ?.getAttribute('src'),
    ).toBe(photoSrc);
    expect(postImage(existing.textContent)).toBeNull();

    await user.click(screen.getByRole('link', { name: 'Profile' }));
    await screen.findByRole('region', { name: 'Activity' });
    await screen.findByText(mine.textContent);
    expect(postImage(mine.textContent)?.getAttribute('src')).toBe(photoSrc);
    expect(
      container.querySelector('.profile-avatar img')?.getAttribute('src'),
    ).toBe(photoSrc);

    await user.click(screen.getByRole('link', { name: 'Saved posts' }));
    await screen.findByRole('heading', { name: 'Saved posts' });
    await screen.findByText(mine.textContent);
    expect(postImage(mine.textContent)?.getAttribute('src')).toBe(photoSrc);

    act(() => {
      window.history.pushState(null, '', `/posts/${mine.id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText(ownComment.content);
    expect(postImage(mine.textContent)?.getAttribute('src')).toBe(photoSrc);
    const commentImage = (text: string) =>
      screen
        .getByText(text)
        .closest('li')
        ?.querySelector('.community-avatar img');
    expect(commentImage(ownComment.content)?.getAttribute('src')).toBe(
      photoSrc,
    );
    expect(commentImage(otherComment.content)).toBeNull();
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url === avatarPath),
    ).toHaveLength(1);
    expect(fetch).toHaveBeenCalledWith(
      avatarPath,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith(photoSrc));
  });

  it('applies combined feed filters, keeps options when paging, and restores defaults', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const interestId = 'a739afdb-8ed8-4814-a925-278e88c90855';
    vi.mocked(loadInterestCatalog).mockResolvedValue([
      { id: interestId, name: 'Food Access' },
    ]);
    const filteredQuery = `${feedPath}&sort=newest&authorType=organization&following=not-following&interestIds=${interestId}&recommendedOnly=true`;
    const filteredPageTwo = filteredQuery.replace('page=0', 'page=1');
    const matched = discoveryPost({
      ...existing,
      id: 'matched',
      textContent: 'Help pack groceries.',
    });
    const more = {
      ...matched,
      id: 'more',
      textContent: 'Second food share opportunity.',
    };
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url === homeFeedPath)
        return json({ ...emptyFeed, items: [discoveryPost(existing)] });
      if (url === filteredQuery)
        return json({ ...emptyFeed, items: [matched], hasNext: true });
      if (url === filteredPageTwo)
        return json({ ...emptyFeed, page: 1, items: [more] });
      throw new Error(`Unexpected URL ${url}`);
    });

    const user = userEvent.setup();
    render(<App />);
    const feed = within(
      await screen.findByRole('region', { name: 'Your community' }),
    );
    await feed.findByText(existing.textContent);
    expect(fetch).toHaveBeenCalledWith(homeFeedPath, expect.anything());
    const trigger = feed.getByRole('button', { name: 'Filter & sort posts' });
    await user.click(trigger);
    const panel = within(
      await screen.findByRole('dialog', { name: 'Filter & sort' }),
    );
    expect(panel.getByRole('combobox', { name: 'Sort by' })).toHaveProperty(
      'value',
      'recommended',
    );
    await user.selectOptions(
      panel.getByRole('combobox', { name: 'Sort by' }),
      'newest',
    );
    await user.click(
      panel.getByRole('button', { name: 'Close filter and sort' }),
    );
    expect(fetch).not.toHaveBeenCalledWith(
      `${feedPath}&sort=newest`,
      expect.anything(),
    );

    await user.click(trigger);
    const reopened = within(
      await screen.findByRole('dialog', { name: 'Filter & sort' }),
    );
    expect(reopened.getByRole('combobox', { name: 'Sort by' })).toHaveProperty(
      'value',
      'recommended',
    );
    await user.selectOptions(
      reopened.getByRole('combobox', { name: 'Sort by' }),
      'newest',
    );
    await user.selectOptions(
      reopened.getByRole('combobox', { name: 'Posted by' }),
      'organization',
    );
    await user.selectOptions(
      reopened.getByRole('combobox', { name: 'Follow status' }),
      'not-following',
    );
    await user.click(reopened.getByRole('checkbox', { name: 'Food Access' }));
    await user.click(
      reopened.getByRole('checkbox', { name: 'Recommended only' }),
    );
    expect(fetch).not.toHaveBeenCalledWith(filteredQuery, expect.anything());
    await user.click(reopened.getByRole('button', { name: 'Apply' }));
    await feed.findByText(matched.textContent);
    expect(feed.queryByText(existing.textContent)).toBeNull();
    await user.click(feed.getByRole('button', { name: 'Load more posts' }));
    await feed.findByText(more.textContent);
    expect(fetch).toHaveBeenCalledWith(filteredPageTwo, expect.anything());
    expect(feed.getByText(matched.textContent)).toBeTruthy();

    await user.click(
      feed.getByRole('button', { name: 'Filter & sort posts (active)' }),
    );
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    await feed.findByText(existing.textContent);
    expect(feed.queryByText(matched.textContent)).toBeNull();
  });

  it('publishes selected catalog tags and explains a recommended member post', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const food = {
      id: 'a739afdb-8ed8-4814-a925-278e88c90855',
      name: 'Food Access',
    };
    const outdoors = {
      id: '75ae3610-ac80-4a9b-b393-6f57217f0737',
      name: 'Environment & Outdoors',
    };
    vi.mocked(loadInterestCatalog).mockResolvedValueOnce([food, outdoors]);
    const matched = discoveryPost({
      ...existing,
      interestTags: [food],
      recommendationReasons: [
        {
          type: 'MATCHED_POST_INTEREST',
          interestId: food.id,
          interestName: food.name,
        },
      ],
    });
    const published = { ...created, interestTags: [outdoors] };
    let posted = false;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me') return json(profile);
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url === homeFeedPath)
        return json({
          ...emptyFeed,
          items: posted ? [discoveryPost(published), matched] : [matched],
        });
      if (url === '/api/posts' && options?.method === 'POST') {
        posted = true;
        return json(published, 201);
      }
      throw new Error('Unexpected request');
    });
    const user = userEvent.setup();
    render(<App />);
    const match = within(
      (await screen.findByText(matched.textContent)).closest('article')!,
    );
    expect(
      match.getByText('Tagged with Food Access, one of your interests'),
    ).toBeTruthy();
    expect(
      match.getByRole('list', { name: 'Post interest tags' }).textContent,
    ).toBe(food.name);
    expect(match.getByRole('button', { name: 'Follow' })).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: /Share a little good/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Add interest tags' }));
    await user.click(await screen.findByRole('checkbox', { name: food.name }));
    await user.click(screen.getByRole('checkbox', { name: outdoors.name }));
    await user.click(screen.getByRole('checkbox', { name: food.name }));
    await user.type(
      screen.getByRole('textbox', { name: 'Write a post' }),
      created.textContent,
    );
    await user.click(screen.getByRole('button', { name: 'Post' }));
    const card = within(
      (await screen.findByText(created.textContent)).closest('article')!,
    );
    expect(
      card.getByRole('list', { name: 'Post interest tags' }).textContent,
    ).toBe(outdoors.name);
    expect(fetch).toHaveBeenCalledWith(
      '/api/posts',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          textContent: created.textContent,
          interestIds: [outdoors.id],
        }),
      }),
    );
  });

  it('uses feed follow status and keeps recommended posts visible when a follow succeeds or fails', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const matched = discoveryPost({
      ...existing,
      authorType: 'ORGANIZATION',
      organizationId,
      organization: { id: organizationId, name: organization.name },
      recommendationReasons: [
        {
          type: 'MATCHED_INTEREST',
          interestId: 'a739afdb-8ed8-4814-a925-278e88c90855',
          interestName: 'Food Access',
        },
      ],
    });
    const second = {
      ...matched,
      id: 'second-matching-post',
      textContent: 'Another food share update.',
    };
    const followed = discoveryPost({
      ...existing,
      id: 'followed-person-post',
      textContent: 'News from a person you follow.',
      following: true,
      recommendationReasons: [{ type: 'FOLLOWED_AUTHOR' }],
    });
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url === homeFeedPath)
        return json({ ...emptyFeed, items: [matched, second, followed] });
      throw new Error(`Unexpected URL ${url}`);
    });
    vi.mocked(updateFollow).mockRejectedValueOnce(
      new ApiError(403, 'FORBIDDEN'),
    );

    const user = userEvent.setup();
    render(<App />);
    const first = within(
      (await screen.findByText(matched.textContent)).closest('article')!,
    );
    const another = within(
      screen.getByText(second.textContent).closest('article')!,
    );
    expect(
      first.getByText('Matches your interest in Food Access'),
    ).toBeTruthy();
    expect(screen.getByText('You follow this person')).toBeTruthy();
    expect(loadFollowStatus).not.toHaveBeenCalled();

    await user.click(first.getByRole('button', { name: 'Follow' }));
    expect((await first.findByRole('alert')).textContent).toContain(
      'Couldn’t confirm',
    );
    expect(another.getByRole('button', { name: 'Follow' })).toBeTruthy();
    await user.click(first.getByRole('button', { name: 'Follow' }));
    await first.findByRole('button', { name: 'Following' });
    expect(another.getByRole('button', { name: 'Following' })).toBeTruthy();
    expect(first.getByText(matched.textContent)).toBeTruthy();
    expect(updateFollow).toHaveBeenLastCalledWith(
      { id: organizationId, kind: 'organization' },
      true,
      'access-token',
      expect.any(AbortSignal),
    );
    expect(loadFollowStatus).not.toHaveBeenCalled();
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url === homeFeedPath),
    ).toHaveLength(1);
  });

  it('publishes inline, shows the post first, and loads comments only when expanded', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const commentPath = `/api/posts/${existing.id}/comments`;
    const threadPath = `${commentPath}?page=0&size=100`;
    const comment = {
      id: 'existing-comment',
      postId: existing.id,
      authorId: existing.authorId,
      content: 'Thank you for helping!',
      createdAt: existing.createdAt,
    };
    let published = false;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me') return json(profile);
      if (url === homeFeedPath)
        return json({
          ...emptyFeed,
          items: (published ? [created, existing] : [existing]).map(
            discoveryPost,
          ),
        });
      if (url === '/api/posts' && options?.method === 'POST') {
        published = true;
        return json(created, 201);
      }
      if (url === `/api/posts/${existing.id}/like`)
        return new Response(null, { status: 204 });
      if (url === threadPath)
        return json({ items: [comment], page: 0, size: 100, hasNext: false });
      if (url === commentPath)
        return json(
          {
            ...comment,
            id: 'new-comment',
            authorId: id,
            content: 'Glad to hear it!',
          },
          201,
        );
      throw new Error(`Unexpected URL ${url}`);
    });
    render(<App />);
    await screen.findByText(existing.textContent);
    expect(screen.queryByText(comment.content)).toBeNull();
    expect(
      vi.mocked(fetch).mock.calls.some(([url]) => url === threadPath),
    ).toBe(false);

    await userEvent.click(
      screen.getByRole('button', { name: /Share a little good/ }),
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Write a post' }),
      created.textContent,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    await screen.findByText('Post published.');
    await screen.findByText(created.textContent);
    const feed = within(screen.getByRole('region', { name: 'Your community' }));
    const cards = feed.getAllByRole('article');
    expect(within(cards[0]).getByText(created.textContent)).toBeTruthy();
    expect(within(cards[0]).getByText('Sam Example')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      '/api/posts',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ textContent: created.textContent }),
      }),
    );

    const card = within(cards[1]);
    await userEvent.click(card.getByRole('button', { name: 'Like' }));
    expect(
      (await card.findByRole('button', { name: 'Liked' })).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
    await userEvent.click(card.getByRole('button', { name: 'Comment' }));
    await card.findByText(comment.content);
    await userEvent.type(
      card.getByRole('textbox', { name: 'Write a comment' }),
      'Glad to hear it!',
    );
    await userEvent.click(card.getByRole('button', { name: 'Post comment' }));
    await card.findByText('Glad to hear it!');
    expect(card.getByText('1 like · 2 comments')).toBeTruthy();
    await userEvent.type(
      card.getByRole('textbox', { name: 'Write a comment' }),
      'Discard this draft',
    );
    await userEvent.click(card.getByRole('button', { name: 'Cancel' }));
    expect(card.queryByText(comment.content)).toBeNull();
    expect(card.queryByRole('textbox')).toBeNull();
  });

  it('uploads a selected image as multipart and can show a private image through Storage', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const imageReference =
      'social-posts/posts/bb73653c-38f9-4137-ad8d-668350f19012.png';
    const download = vi.fn().mockResolvedValue({
      data: new Blob(['png'], { type: 'image/png' }),
      error: null,
    });
    auth.storageFrom.mockReturnValue({
      getPublicUrl: () => ({
        data: { publicUrl: 'https://example.test/public.png' },
      }),
      download,
    });
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:test-post-image';
        static revokeObjectURL = vi.fn();
      },
    );
    const photoPost = { ...created, textContent: null, imageReference };
    let published = false;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === homeFeedPath)
        return json({
          ...emptyFeed,
          items: published ? [discoveryPost(photoPost)] : [],
        });
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url === '/api/posts') {
        published = true;
        return json(photoPost, 201);
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    render(<App />);
    await screen.findByText(/No posts yet/);
    await userEvent.click(
      screen.getByRole('button', { name: /Share a little good/ }),
    );
    const file = new File(['png'], 'photo.png', { type: 'image/png' });
    const chooser = screen.getByLabelText<HTMLInputElement>(
      'Add image (optional)',
    );
    expect(chooser.multiple).toBe(false);
    expect(chooser.getAttribute('accept')).toBe('image/jpeg,image/png');
    expect(
      document.getElementById(chooser.getAttribute('aria-describedby')!)
        ?.textContent,
    ).toContain('One JPEG or PNG image, up to 5 MB.');
    await userEvent.upload(chooser, file);
    expect(
      screen.getByRole('img', { name: 'Selected image preview' }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    const image = await screen.findByRole('img', {
      name: 'Image attached to this post',
    });
    const request = vi
      .mocked(fetch)
      .mock.calls.find(([url]) => url === '/api/posts')?.[1];
    expect(request?.method).toBe('POST');
    expect(new Headers(request?.headers).has('Content-Type')).toBe(false);
    expect((request?.body as FormData).get('image')).toBe(file);
    expect(image.getAttribute('src')).toBe('https://example.test/public.png');
    fireEvent.error(image);
    await waitFor(() =>
      expect(
        screen
          .getByRole('img', { name: 'Image attached to this post' })
          .getAttribute('src'),
      ).toBe('blob:test-post-image'),
    );
    expect(download).toHaveBeenCalled();
  });

  it('uses a private Saved posts page and keeps unsaved cards in place until reload', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    let saved = [
      { ...created, saved: true },
      { ...existing, saved: true },
    ];
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me') return json(profile);
      if (url === savedPath)
        return json({ items: saved, page: 0, size: 100, hasNext: false });
      if (url === `/api/posts/${existing.id}/save`) {
        saved = saved.filter((post) => post.id !== existing.id);
        if (options?.method === 'PUT')
          saved = [{ ...existing, saved: true }, ...saved];
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    let view = render(<App />);
    await userEvent.click(
      await screen.findByRole('link', { name: 'Saved posts' }),
    );
    await screen.findByText(existing.textContent);
    expect(window.location.pathname).toBe('/profile/saved-posts');
    expect(screen.getByRole('link', { name: 'Back to profile' })).toBeTruthy();
    const oldCard = within(
      screen.getByRole('article', { name: 'Community member' }),
    );
    await userEvent.click(oldCard.getByRole('button', { name: 'Saved' }));
    expect(
      (await oldCard.findByRole('button', { name: 'Save' })).getAttribute(
        'aria-pressed',
      ),
    ).toBe('false');
    expect(oldCard.getByText(existing.textContent)).toBeTruthy();
    await userEvent.click(oldCard.getByRole('button', { name: 'Save' }));
    await oldCard.findByRole('button', { name: 'Saved' });
    expect(screen.getAllByRole('article')[1]).toBe(
      oldCard.getByText(existing.textContent).closest('article'),
    );

    view.unmount();
    view = render(<App />);
    await screen.findByText(existing.textContent);
    expect(
      within(screen.getAllByRole('article')[0]).getByText(existing.textContent),
    ).toBeTruthy();
    await userEvent.click(
      within(screen.getAllByRole('article')[0]).getByRole('button', {
        name: 'Saved',
      }),
    );
    await screen.findByRole('button', { name: 'Save' });
    view.unmount();
    render(<App />);
    await screen.findByText(created.textContent);
    expect(screen.queryByText(existing.textContent)).toBeNull();
  });
});

describe('verified hours on profiles', () => {
  const memberId = 'da4b6681-8301-4313-b734-ad76030d0446';
  const organizationHoursPath = `/api${organizationPath}/volunteer-hours`;
  const summary = {
    totalHours: 24.5,
    organizations: [
      { organizationId, organizationName: organization.name, hours: 16 },
      {
        organizationId: memberId,
        organizationName: 'Atlanta Park Stewards',
        hours: 8.5,
      },
    ],
  };
  const fallback = (url: string) => {
    if (url === '/api/users/me') return json(profile);
    if (url === `/api/users/${memberId}`)
      return json({
        id: memberId,
        firstName: 'Jordan',
        lastName: 'Davis',
        bio: null,
        avatarUrl: null,
      });
    if (url === `/api${organizationPath}`) return json(organization);
    if (url === feedPath) return json(emptyFeed);
    if (url === opportunityPath) return json(emptyOpportunities);
    throw new Error('Unexpected request');
  };

  beforeEach(async () => {
    restore();
    const api =
      await vi.importActual<typeof import('./api/hours')>('./api/hours');
    vi.mocked(loadVolunteerHours).mockImplementation(api.loadVolunteerHours);
    vi.mocked(loadOrganizationHours).mockImplementation(
      api.loadOrganizationHours,
    );
  });

  it('puts the owner card under account details and links the organization breakdown', async () => {
    window.history.replaceState(null, '', '/profile');
    const path = `/api/users/${id}/volunteer-hours`;
    vi.mocked(fetch).mockImplementation(async (url) =>
      url === path ? json(summary) : fallback(String(url)),
    );
    render(<App />);
    const card = await screen.findByRole('region', { name: 'Volunteer hours' });
    const details = screen.getByRole('region', { name: 'Account details' });
    expect(details.nextElementSibling).toBe(card);
    expect(
      (await within(card).findByText('24.5')).parentElement?.textContent,
    ).toBe('24.5 verified hours');
    expect(
      within(card).getByRole('link', { name: 'My Hours' }).getAttribute('href'),
    ).toBe('/events/hours');
    const breakdown = within(card).getByText('See breakdown');
    expect(breakdown.parentElement?.hasAttribute('open')).toBe(false);
    await userEvent.click(breakdown);
    expect(breakdown.parentElement?.hasAttribute('open')).toBe(true);
    expect(
      within(card)
        .getByRole('link', { name: organization.name })
        .getAttribute('href'),
    ).toBe(organizationPath);
    expect(within(card).getByText('8.5 h')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(
      path,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
  });

  it('shows only a verified summary in the right column of a member profile', async () => {
    window.history.replaceState(null, '', `/members/${memberId}`);
    vi.mocked(fetch).mockImplementation(async (url) =>
      url === `/api/users/${memberId}/volunteer-hours`
        ? json({ totalHours: 0, organizations: [] })
        : fallback(String(url)),
    );
    render(<App />);
    const card = await screen.findByRole('region', { name: 'Volunteer hours' });
    expect(card.parentElement?.classList.contains('profile-sidebar')).toBe(
      true,
    );
    expect(
      (await within(card).findByText('0')).parentElement?.textContent,
    ).toBe('0 verified hours');
    expect(within(card).queryByText('See breakdown')).toBeNull();
    expect(within(card).queryByRole('link', { name: 'My Hours' })).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/users/me/hours'),
      expect.anything(),
    );
  });

  it('shows an organization total under About and can retry a summary failure', async () => {
    window.history.replaceState(null, '', organizationPath);
    let attempts = 0;
    vi.mocked(fetch).mockImplementation(async (url) =>
      url === organizationHoursPath
        ? ++attempts === 1
          ? json({ code: 'HOURS_UNAVAILABLE' }, 503)
          : json({ totalHours: 16.75 })
        : fallback(String(url)),
    );
    render(<App />);
    const card = await screen.findByRole('region', {
      name: 'Verified volunteer hours',
    });
    expect(
      screen.getByRole('region', { name: 'About' }).nextElementSibling,
    ).toBe(card);
    await within(card).findByText('Couldn’t load verified hours.');
    await userEvent.click(
      within(card).getByRole('button', { name: 'Try again' }),
    );
    expect(
      (await within(card).findByText('16.75')).parentElement?.textContent,
    ).toBe('16.75 hours');
    expect(within(card).queryByText('See breakdown')).toBeNull();
  });
});

describe('organization hour review', () => {
  const queue = '/api/organizations/me/hours';
  const pagePath = (page: number) => `${queue}?page=${page}&size=20`;
  const reviewer = { ...profile, organizationId, organizationRole: 'OWNER' };
  const claim = {
    id: '7129f472-fff5-4d32-ab39-7edc91c91d8b',
    organizationId,
    organizationName: organization.name,
    volunteerFirstName: 'Jordan',
    volunteerLastName: 'Davis',
    eventTitle: 'Garden workday',
    workDate: '2026-11-12',
    hours: 2.5,
    description: 'Prepared garden beds.',
    status: 'PENDING',
    submittedAt: '2026-11-15T18:00:00Z',
    decidedAt: null,
    canReview: true,
  };
  const own = {
    ...claim,
    id: '56cc761d-c182-48a8-b5dc-cc99c6e3fe16',
    volunteerFirstName: 'Sam',
    volunteerLastName: 'Example',
    description: 'Planted seedlings.',
    canReview: false,
  };
  const list = (items: object[], page = 0, hasNext = false) =>
    json({ items, page, size: 20, hasNext });
  const base = (
    url: string,
    account: typeof profile | typeof reviewer = reviewer,
  ) => {
    if (url === '/api/users/me') return json(account);
    if (url === `/api${organizationPath}`) return json(organization);
    if (url === opportunityPath) return json(emptyOpportunities);
    throw new Error('Unexpected request');
  };

  beforeEach(() => {
    restore();
    window.history.replaceState(null, '', organizationPath);
  });

  it.each([profile, { ...reviewer, organizationId: id }])(
    'keeps review controls off profiles the viewer cannot manage',
    async (account) => {
      vi.mocked(fetch).mockImplementation(async (url) =>
        base(String(url), account),
      );
      render(<App />);
      await screen.findByRole('heading', { name: organization.name, level: 1 });
      expect(screen.queryByRole('button', { name: 'Review hours' })).toBeNull();
      expect(fetch).not.toHaveBeenCalledWith(pagePath(0), expect.anything());
    },
  );

  it.each([
    ['OWNER', 'Approve', 'APPROVED', 'Hours approved.'],
    ['ADMIN', 'Decline', 'DENIED', 'Hours declined.'],
  ])(
    'lets an %s confirm %s and refreshes the pending queue',
    async (role, action, status, notice) => {
      let decided = false;
      const path = `${queue}/${claim.id}/decision`;
      vi.mocked(fetch).mockImplementation(async (url) => {
        if (url === pagePath(0)) return list(decided ? [own] : [claim, own]);
        if (url === path) {
          decided = true;
          return json({
            ...claim,
            status,
            decidedAt: '2026-11-16T14:00:00Z',
            canReview: false,
          });
        }
        return base(String(url), { ...reviewer, organizationRole: role });
      });

      const user = userEvent.setup();
      render(<App />);
      const trigger = await screen.findByRole('button', {
        name: 'Review hours',
      });
      expect(fetch).not.toHaveBeenCalledWith(pagePath(0), expect.anything());
      await user.click(trigger);
      const dialog = within(
        screen.getByRole('dialog', { name: 'Review hours' }),
      );
      const choose = await dialog.findByRole('button', {
        name: `${action} hours for Jordan Davis`,
      });
      expect(dialog.getByText('Prepared garden beds.')).toBeTruthy();
      expect(
        dialog.getByRole<HTMLButtonElement>('button', {
          name: 'Approve hours for Sam Example',
        }).disabled,
      ).toBe(true);
      expect(
        dialog.getByRole<HTMLButtonElement>('button', {
          name: 'Decline hours for Sam Example',
        }).disabled,
      ).toBe(true);
      await user.click(choose);
      await user.click(dialog.getByRole('button', { name: 'Cancel' }));
      expect(fetch).not.toHaveBeenCalledWith(path, expect.anything());
      await user.click(choose);
      await user.click(
        dialog.getByRole('button', { name: `Confirm ${action.toLowerCase()}` }),
      );
      await dialog.findByText(notice);
      expect(fetch).toHaveBeenCalledWith(
        path,
        expect.objectContaining({
          method: 'PATCH',
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
          body: JSON.stringify({ status }),
        }),
      );
      await waitFor(() =>
        expect(
          dialog.queryByRole('heading', { name: 'Jordan Davis' }),
        ).toBeNull(),
      );
      expect(
        vi.mocked(fetch).mock.calls.filter(([url]) => url === pagePath(0)),
      ).toHaveLength(2);
      await user.click(dialog.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    },
  );

  it('shows a pending indicator on return to the tab and clears it after the last claim is reviewed', async () => {
    const indicatorPath = `${queue}?page=0&size=1`;
    let pending = false;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === indicatorPath)
        return json({
          items: pending ? [claim] : [],
          page: 0,
          size: 1,
          hasNext: false,
        });
      if (url === pagePath(0)) return list(pending ? [claim] : []);
      if (url === `${queue}/${claim.id}/decision`) {
        pending = false;
        return json({
          ...claim,
          status: 'APPROVED',
          canReview: false,
          decidedAt: '2026-11-16T14:00:00Z',
        });
      }
      return base(String(url));
    });
    const user = userEvent.setup();
    render(<App />);
    const trigger = await screen.findByRole('button', { name: 'Review hours' });
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(indicatorPath, expect.anything()),
    );
    expect(trigger.hasAttribute('data-pending')).toBe(false);
    pending = true;
    fireEvent(window, new Event('focus'));
    await waitFor(() =>
      expect(trigger.getAttribute('aria-description')).toBe(
        'Pending hour claims',
      ),
    );
    expect(trigger.hasAttribute('data-pending')).toBe(true);

    await user.click(trigger);
    const dialog = within(screen.getByRole('dialog', { name: 'Review hours' }));
    await user.click(
      await dialog.findByRole('button', {
        name: 'Approve hours for Jordan Davis',
      }),
    );
    await user.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    await dialog.findByText('No pending claims.');
    expect(trigger.hasAttribute('data-pending')).toBe(false);
  });

  it('preserves the queue on an uncertain failure and refreshes a claim already reviewed', async () => {
    const path = `${queue}/${claim.id}/decision`;
    let reads = 0;
    let writes = 0;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === pagePath(0)) {
        reads++;
        if (reads === 2) return json({ code: 'HOURS_UNAVAILABLE' }, 503);
        return list(writes === 2 ? [] : [claim]);
      }
      if (url === path) {
        writes++;
        return writes === 1
          ? json({ code: 'HOURS_UNAVAILABLE' }, 503)
          : json({ code: 'HOUR_CLAIM_ALREADY_DECIDED' }, 409);
      }
      return base(String(url));
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      await screen.findByRole('button', { name: 'Review hours' }),
    );
    const dialog = within(screen.getByRole('dialog', { name: 'Review hours' }));
    const approve = await dialog.findByRole<HTMLButtonElement>('button', {
      name: 'Approve hours for Jordan Davis',
    });
    await user.click(approve);
    await user.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    await dialog.findByText('Couldn’t load pending claims.');
    expect(dialog.getByText(/Couldn’t confirm the decision/)).toBeTruthy();
    expect(dialog.getByRole('heading', { name: 'Jordan Davis' })).toBeTruthy();
    expect(approve.disabled).toBe(true);
    expect(writes).toBe(1);
    await user.click(dialog.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(approve.disabled).toBe(false));
    await user.click(approve);
    await user.click(dialog.getByRole('button', { name: 'Confirm approve' }));
    await dialog.findByText('This claim was already reviewed.');
    await dialog.findByText('No pending claims.');
    expect(writes).toBe(2);
  });

  it('clears private queue data when review permission is revoked', async () => {
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === pagePath(0)) return list([claim]);
      if (url === `${queue}/${claim.id}/decision`)
        return json({ code: 'FORBIDDEN' }, 403);
      return base(String(url));
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      await screen.findByRole('button', { name: 'Review hours' }),
    );
    const dialog = within(screen.getByRole('dialog', { name: 'Review hours' }));
    await user.click(
      await dialog.findByRole('button', {
        name: 'Decline hours for Jordan Davis',
      }),
    );
    await user.click(dialog.getByRole('button', { name: 'Confirm decline' }));
    await dialog.findByText(/You no longer have permission/);
    expect(dialog.queryByRole('heading', { name: 'Jordan Davis' })).toBeNull();
  });
});

describe('volunteer hours', () => {
  const hoursPath = '/api/users/me/hours';
  const historyPath = (page: number) => `${hoursPath}?page=${page}&size=20`;
  const event = {
    id: 'registration-hours',
    eventId: 'c597c9f7-4c4f-4c71-83aa-866fa418a5ee',
    organizationId,
    title: 'Grant Park Cleanup',
    eventStart: '2026-11-12T22:00:00Z',
    eventEnd: '2026-11-13T00:00:00Z',
    registeredAt: '2026-11-01T18:00:00Z',
    location: 'Grant Park',
  };
  const claim = {
    id: '7129f472-fff5-4d32-ab39-7edc91c91d8b',
    organizationId,
    organizationName: organization.name,
    eventId: null,
    eventTitle: null,
    workDate: '2026-11-12',
    hours: 2.5,
    description: 'Sorted donations.',
    status: 'PENDING',
    submittedAt: '2026-11-15T18:00:00Z',
    decidedAt: null,
  };
  const history = (items: object[], page = 0, hasNext = false) =>
    json({ items, page, size: 20, hasNext });

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-11-30T13:00:00Z'));
    restore();
    window.history.replaceState(null, '', '/events/hours');
  });

  afterEach(() => vi.useRealTimers());

  it('uses organization search, preserves a rejected draft, and refreshes history after submitting', async () => {
    const search = '/api/search/organizations?q=Gardens&page=0&size=20';
    let attempts = 0;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === historyPath(0)) return history(attempts === 2 ? [claim] : []);
      if (url === search) return history([organization]);
      if (url === hoursPath) {
        attempts++;
        return attempts === 1
          ? json({ code: 'INVALID_DESCRIPTION' }, 400)
          : json(claim, 201);
      }
      throw new Error('Unexpected request');
    });

    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('No hours logged yet.');
    const trigger = screen.getByRole('button', { name: 'Log hours' });
    await user.click(trigger);
    const dialog = within(screen.getByRole('dialog', { name: 'Log hours' }));
    await user.type(
      dialog.getByRole('searchbox', { name: 'Organization' }),
      'Gardens',
    );
    await user.click(
      await dialog.findByRole('button', { name: organization.name }),
    );
    fireEvent.change(dialog.getByLabelText('Work date (UTC)'), {
      target: { value: claim.workDate },
    });
    const hours = dialog.getByLabelText('Hours') as HTMLInputElement;
    const description = dialog.getByLabelText(
      'What did you do?',
    ) as HTMLTextAreaElement;
    await user.type(hours, '2.555');
    await user.type(description, 'Sorted donations.');
    await user.click(dialog.getByRole('button', { name: 'Submit hours' }));
    expect(dialog.getByRole('alert').textContent).toContain(
      'up to two decimal places',
    );
    expect(attempts).toBe(0);

    await user.clear(hours);
    await user.type(hours, '2.50');
    await user.click(dialog.getByRole('button', { name: 'Submit hours' }));
    await dialog.findByText(/Enter a description of what you did/);
    expect(hours.value).toBe('2.50');
    expect(description.value).toBe('Sorted donations.');
    expect((dialog.getByRole('searchbox') as HTMLInputElement).value).toBe(
      organization.name,
    );

    await user.click(dialog.getByRole('button', { name: 'Submit hours' }));
    await screen.findByText('Hours submitted for review.');
    expect(await screen.findByText('Pending')).toBeTruthy();
    expect(screen.getByText('2.5 hours')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(
      hoursPath,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
        body: JSON.stringify({
          organizationId,
          workDate: claim.workDate,
          hours: 2.5,
          description: 'Sorted donations.',
        }),
      }),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('opens the hours form for a completed event and submits its ID and eligible UTC date', async () => {
    window.history.replaceState(null, '', '/events');
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === '/api/users/me/registrations?page=0&size=100')
        return json({ items: [event], page: 0, size: 100, hasNext: false });
      if (url === `/api${organizationPath}`) return json(organization);
      if (url === hoursPath)
        return json(
          { ...claim, eventId: event.eventId, eventTitle: event.title },
          201,
        );
      if (url === historyPath(0)) return history([]);
      throw new Error('Unexpected request');
    });

    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByText('Past events'));
    await user.click(
      await screen.findByRole('button', { name: new RegExp(event.title) }),
    );
    const details = within(screen.getByRole('dialog', { name: event.title }));
    await user.click(details.getByRole('button', { name: 'Log hours' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Log hours' }));
    await dialog.findByText(organization.name);
    const date = dialog.getByLabelText('Work date (UTC)') as HTMLInputElement;
    expect(date.value).toBe('2026-11-12');
    expect(date.max).toBe('2026-11-12');

    await user.type(dialog.getByLabelText('Hours'), '1');
    await user.type(
      dialog.getByLabelText('What did you do?'),
      'Collected litter.',
    );
    await user.click(dialog.getByRole('button', { name: 'Submit hours' }));
    await screen.findByText('Hours submitted for review.');
    expect(fetch).toHaveBeenCalledWith(
      hoursPath,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          eventId: event.eventId,
          workDate: '2026-11-12',
          hours: 1,
          description: 'Collected litter.',
        }),
      }),
    );
    await user.click(screen.getByRole('link', { name: 'My Hours' }));
    await screen.findByRole('heading', { name: 'My Hours' });
  });

  it('retries loading and pages through approved and denied history', async () => {
    let loads = 0;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === historyPath(0)) {
        loads++;
        return loads === 1
          ? json({ code: 'HOURS_UNAVAILABLE' }, 503)
          : history(
              [
                {
                  ...claim,
                  status: 'APPROVED',
                  decidedAt: '2026-11-17T18:00:00Z',
                },
              ],
              0,
              true,
            );
      }
      if (url === historyPath(1))
        return history([{ ...claim, status: 'DENIED' }], 1);
      throw new Error('Unexpected request');
    });
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('Couldn’t load your hours.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Approved');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Denied');
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByText('Approved');
  });
});

describe('my events', () => {
  const listPath = '/api/users/me/registrations?page=0&size=100';
  const first = {
    id: 'registration-one',
    eventId: 'event-one',
    organizationId,
    title: 'Grant Park Cleanup',
    eventStart: new Date(2026, 10, 21, 21).toISOString(),
    eventEnd: new Date(2026, 10, 21, 22).toISOString(),
    location: 'Grant Park, Atlanta, GA',
    registeredAt: '2026-11-01T18:00:00Z',
  };
  const later = {
    ...first,
    id: 'registration-two',
    eventId: 'event-two',
    title: 'Trail Maintenance Day',
    eventStart: new Date(2026, 11, 5, 10).toISOString(),
    eventEnd: new Date(2026, 11, 5, 12).toISOString(),
  };
  const past = {
    ...first,
    id: 'registration-three',
    eventId: 'event-three',
    title: 'Neighborhood Litter Walk',
    eventStart: new Date(2026, 10, 8, 10).toISOString(),
    eventEnd: new Date(2026, 10, 8, 12).toISOString(),
  };
  const cancelPath = `/api/opportunities/${first.eventId}/registrations/me`;
  const published = {
    id: first.eventId,
    organizationId,
    creatorId: id,
    title: first.title,
    description: 'Pick up litter along the walking paths. Gloves are provided.',
    location: first.location,
    eventStart: first.eventStart,
    eventEnd: first.eventEnd,
    createdAt: organization.createdAt,
    imageUrl: null,
    registrationType: 'INTERNAL',
    registrationUrl: null,
  };

  beforeEach(() => {
    vi.setSystemTime(new Date(2026, 10, 17, 12));
    restore();
    window.history.replaceState(null, '', '/events');
  });

  afterEach(() => vi.useRealTimers());

  it('sorts a paginated list and places each event on its local calendar date', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(
        json({ items: [later, past], page: 0, size: 100, hasNext: true }),
      )
      .mockResolvedValueOnce(
        json({ items: [first], page: 1, size: 100, hasNext: false }),
      );
    render(<App />);
    const upcoming = within(
      await screen.findByRole('region', { name: 'Upcoming' }),
    );
    await upcoming.findByRole('button', { name: /Grant Park Cleanup/ });
    expect(
      upcoming.getAllByRole('button').map((button) => button.textContent),
    ).toEqual([
      expect.stringContaining('Grant Park Cleanup'),
      expect.stringContaining('Trail Maintenance Day'),
    ]);
    expect(screen.getByRole('link', { name: 'Events' })).toHaveProperty(
      'ariaCurrent',
      'page',
    );
    const pastEvents = screen.getByText('Past events');
    expect(pastEvents.closest('details')?.open).toBe(false);
    await userEvent.click(pastEvents);
    expect(pastEvents.closest('details')?.open).toBe(true);
    await userEvent.click(
      screen.getByRole('button', { name: /Neighborhood Litter Walk/ }),
    );
    const details = screen.getByRole('dialog', {
      name: 'Neighborhood Litter Walk',
    });
    expect(
      within(details).queryByRole('button', { name: 'Cancel registration' }),
    ).toBeNull();
    await userEvent.click(
      within(details).getByRole('button', { name: 'Close event details' }),
    );

    await userEvent.click(screen.getByRole('radio', { name: 'Calendar' }));
    const november = screen.getByRole('table', { name: 'November 2026' });
    const labels = [...november.querySelectorAll('tbody time')].map(
      (time) => time.textContent,
    );
    expect(labels).toEqual(
      Array.from({ length: 35 }, (_, index) =>
        String(index < 30 ? index + 1 : index - 29),
      ),
    );
    const cleanup = within(november).getByRole('button', {
      name: 'Grant Park Cleanup',
    });
    expect(cleanup.closest('td')?.querySelector('time')?.dateTime).toBe(
      '2026-11-21',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Next month' }));
    const december = screen.getByRole('table', { name: 'December 2026' });
    expect(
      within(december).getByRole('button', { name: 'Trail Maintenance Day' }),
    ).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      listPath,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
  });

  it('cancels from the calendar details and removes the event across both views', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(
        json({ items: [first], page: 0, size: 100, hasNext: false }),
      )
      .mockResolvedValueOnce(
        json({
          ...emptyOpportunities,
          items: [{ ...published, id: later.eventId }],
          hasNext: true,
        }),
      )
      .mockResolvedValueOnce(
        json({
          ...emptyOpportunities,
          items: [published],
          page: 1,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    render(<App />);
    await screen.findByRole('button', { name: /Grant Park Cleanup/ });
    await userEvent.click(screen.getByRole('radio', { name: 'Calendar' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Grant Park Cleanup' }),
    );
    const details = within(
      screen.getByRole('dialog', { name: 'Grant Park Cleanup' }),
    );
    expect(details.getByText(first.location)).toBeTruthy();
    expect(await details.findByText(published.description)).toBeTruthy();
    expect(fetch).toHaveBeenLastCalledWith(
      opportunityPath.replace('page=0', 'page=1'),
      expect.anything(),
    );
    await userEvent.click(
      details.getByRole('button', { name: 'Cancel registration' }),
    );
    await userEvent.click(
      details.getByRole('button', { name: 'Keep registration' }),
    );
    expect(fetch).toHaveBeenCalledTimes(4);
    await userEvent.click(
      details.getByRole('button', { name: 'Cancel registration' }),
    );
    await userEvent.click(
      details.getByRole('button', { name: 'Confirm cancellation' }),
    );
    await screen.findByText('Registration canceled.');
    expect(fetch).toHaveBeenLastCalledWith(
      cancelPath,
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(
      screen.queryByRole('button', { name: 'Grant Park Cleanup' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(screen.getByText('No upcoming events yet.')).toBeTruthy();
  });

  it('rechecks registration status after an uncertain cancellation', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(
        json({ items: [first], page: 0, size: 100, hasNext: false }),
      )
      .mockResolvedValueOnce(json({ code: 'OPPORTUNITIES_UNAVAILABLE' }, 503))
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce(
        json({ eventId: first.eventId, registered: false, registration: null }),
      );
    render(<App />);
    await userEvent.click(
      await screen.findByRole('button', { name: /Grant Park Cleanup/ }),
    );
    await screen.findByText('Description unavailable.');
    await userEvent.click(
      screen.getByRole('button', { name: 'Cancel registration' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm cancellation' }),
    );
    await screen.findByText('Registration canceled.');
    expect(fetch).toHaveBeenLastCalledWith(
      cancelPath,
      expect.objectContaining({ method: 'GET' }),
    );
  });
});

describe('profile activity', () => {
  function post(number: number, authorId = id) {
    return {
      id: `activity-${number}`,
      authorId,
      textContent: `Activity post ${number}`,
      imageReference: null,
      createdAt: new Date(Date.UTC(2026, 10, 17, 0, -number)).toISOString(),
      likeCount: 0,
      commentCount: 0,
      liked: false,
      saved: false,
    };
  }

  it('fills the initial batch from multiple pages and loads older matches near the bottom', async () => {
    let reachBottom: (() => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          reachBottom = () =>
            callback(
              [{ isIntersecting: true } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
        }
        observe() {}
        disconnect() {}
      },
    );
    restore();
    window.history.replaceState(null, '', '/profile');
    const secondPage = feedPath.replace('page=0', 'page=1');
    const thirdPage = feedPath.replace('page=0', 'page=2');
    let resolveSecond!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === feedPath || url === homeFeedPath)
        return json({
          ...emptyFeed,
          hasNext: true,
          items: [
            post(1),
            ...Array.from({ length: 19 }, (_, index) =>
              post(index + 101, 'another-author'),
            ),
          ],
        });
      if (url === secondPage)
        return new Promise((resolve) => {
          resolveSecond = resolve;
        });
      if (url === thirdPage)
        return json({ ...emptyFeed, page: 2, items: [post(6), post(7)] });
      throw new Error(`Unexpected URL ${url}`);
    });

    render(<App />);
    const activity = within(
      await screen.findByRole('region', { name: 'Activity' }),
    );
    await activity.findByText('Activity post 1');
    expect(activity.queryByText('Activity post 101')).toBeNull();
    expect(activity.queryByText('You haven’t posted yet.')).toBeNull();
    expect(fetch).toHaveBeenCalledWith(secondPage, expect.anything());
    await act(async () =>
      resolveSecond(
        json({
          ...emptyFeed,
          page: 1,
          hasNext: true,
          items: [post(1), post(2), post(3), post(4), post(5), post(6)],
        }),
      ),
    );
    await activity.findByRole('button', { name: 'Load older posts' });
    expect(activity.getAllByRole('article')).toHaveLength(5);
    expect(activity.queryByText('Activity post 6')).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith(thirdPage, expect.anything());

    act(() => reachBottom?.());
    await activity.findByText('Activity post 7');
    expect(
      activity
        .getAllByRole('article')
        .map((card) => card.querySelector('.post-text')?.textContent),
    ).toEqual(
      Array.from({ length: 7 }, (_, index) => `Activity post ${index + 1}`),
    );
    expect(
      activity.queryByRole('button', { name: 'Load older posts' }),
    ).toBeNull();
  });

  it('retries the failed page and only shows the empty state after the feed is exhausted', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(
        json({
          ...emptyFeed,
          items: [post(1, 'another-author')],
          hasNext: true,
        }),
      )
      .mockResolvedValueOnce(json({ code: 'SOCIAL_UNAVAILABLE' }, 503))
      .mockResolvedValueOnce(json({ ...emptyFeed, page: 1 }));
    render(<App />);

    const activity = within(
      await screen.findByRole('region', { name: 'Activity' }),
    );
    const retry = await activity.findByRole('button', {
      name: 'Retry activity',
    });
    expect(activity.queryByText('You haven’t posted yet.')).toBeNull();
    await userEvent.click(retry);
    await activity.findByText('You haven’t posted yet.');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/users/me',
      feedPath,
      feedPath.replace('page=0', 'page=1'),
      feedPath.replace('page=0', 'page=1'),
    ]);
  });
});

describe('profile page', () => {
  it('prefills the editor and cancels without saving the draft', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ ...profile, bio: 'Gardens' }))
      .mockResolvedValueOnce(json(emptyFeed));
    render(<App />);
    await screen.findByText('You haven’t posted yet.');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit profile' }),
    );
    const firstName = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'First name',
    });
    expect(firstName.value).toBe('Sam');
    expect(firstName).toBe(document.activeElement);
    expect(
      screen.getByRole<HTMLInputElement>('textbox', { name: 'Last name' })
        .value,
    ).toBe('Example');
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Bio' }).value,
    ).toBe('Gardens');
    await userEvent.type(firstName, 'uel');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(
      screen.queryByRole('form', { name: 'Edit your profile' }),
    ).toBeNull();
    expect(screen.getByRole('heading', { name: 'Sam Example' })).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('sends the changed fields and uses the returned profile across pages', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ ...profile, bio: 'Gardens' }))
      .mockResolvedValueOnce(json(emptyFeed))
      .mockResolvedValueOnce(json({ ...profile, firstName: 'Jordan' }));
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('You haven’t posted yet.');

    await user.click(
      await screen.findByRole('button', { name: 'Edit profile' }),
    );
    const firstName = screen.getByRole('textbox', { name: 'First name' });
    await user.clear(firstName);
    await user.type(firstName, 'Jordan');
    await user.clear(screen.getByRole('textbox', { name: 'Bio' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Profile updated.');
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/users/me',
      expect.objectContaining({
        method: 'PATCH',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ firstName: 'Jordan', bio: null }),
      }),
    );
    expect(
      screen.getByRole('heading', { name: 'Jordan Example' }),
    ).toBeTruthy();
    expect(screen.getByText('No bio yet.')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Feed' }));
    expect(
      await screen.findByRole('heading', { name: /Hi, Jordan/ }),
    ).toBeTruthy();
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/users/me'),
    ).toHaveLength(2);
  });

  it('keeps the draft when a save fails and lets the user retry', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json(emptyFeed))
      .mockResolvedValueOnce(json({ code: 'REQUEST_TOO_LARGE' }, 413))
      .mockResolvedValueOnce(json({ ...profile, bio: 'Gardens' }));
    render(<App />);
    await screen.findByText('You haven’t posted yet.');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit profile' }),
    );
    const bio = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Bio',
    });
    fireEvent.change(bio, { target: { value: '🌱'.repeat(4096) } });
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Your profile update is too large. Try shortening your bio.',
    );
    expect(fetch).toHaveBeenCalledTimes(2);

    fireEvent.change(bio, { target: { value: 'Gardens' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(bio.value).toBe('Gardens');
    expect(screen.getByText('No bio yet.')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Profile updated.');
    expect(screen.getByText('Gardens')).toBeTruthy();
  });

  it('navigates between Feed and Profile with one authenticated profile request', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    render(<App />);
    await screen.findByRole('heading', { name: /Hi, Sam/ });

    const nav = within(
      screen.getByRole('navigation', { name: 'Main navigation' }),
    );
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Feed',
      'Events',
      'Profile',
    ]);
    expect(
      nav.getByRole('link', { name: 'Feed' }).getAttribute('aria-current'),
    ).toBe('page');
    await userEvent.click(nav.getByRole('link', { name: 'Profile' }));
    expect(window.location.pathname).toBe('/profile');
    expect(document.title).toBe('Profile | SOWCIAL');
    expect(
      nav.getByRole('link', { name: 'Profile' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.getByRole('heading', { name: 'Sam Example' })).toBeTruthy();
    expect(screen.getByText('SE')).toBeTruthy();
    expect(screen.getByText('No bio yet.')).toBeTruthy();
    expect(screen.getByText('sam@example.com')).toBeTruthy();
    expect(screen.getByText('November 2026')).toBeTruthy();

    await userEvent.click(nav.getByRole('link', { name: 'Feed' }));
    expect(window.location.pathname).toBe('/home');
    expect(
      await screen.findByRole('heading', { name: /Hi, Sam/ }),
    ).toBeTruthy();
    expect(screen.queryByText('sam@example.com')).toBeNull();
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/users/me'),
    ).toHaveLength(1);

    window.history.back();
    await screen.findByRole('heading', { name: 'Sam Example' });
  });

  it('renders a saved bio and avatar on a direct visit and falls back if the image fails', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch).mockResolvedValue(
      json({
        ...profile,
        bio: 'I volunteer at a community garden.',
        avatarUrl: 'https://example.com/avatar.jpg',
      }),
    );
    const { container } = render(<App />);
    await screen.findByRole('heading', { name: 'Sam Example' });
    expect(screen.getByText('I volunteer at a community garden.')).toBeTruthy();
    const avatar = container.querySelector('.profile-avatar img')!;
    expect(avatar.getAttribute('src')).toBe('https://example.com/avatar.jpg');
    fireEvent.error(avatar);
    expect(screen.getByText('SE')).toBeTruthy();
  });

  it('shows loading and retry on a direct visit while keeping account data private', async () => {
    restore();
    window.history.replaceState(null, '', '/profile');
    vi.mocked(fetch)
      .mockResolvedValueOnce(json({ code: 'ACCOUNT_UNAVAILABLE' }, 503))
      .mockResolvedValue(json(profile));
    render(<App />);
    expect(screen.getByRole('status').textContent).toBe(
      'Loading your profile…',
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('sam@example.com')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Sam Example' });

    act(() => emit('SIGNED_OUT', null));
    await screen.findByRole('heading', { name: 'Welcome back.' });
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(screen.queryByText('sam@example.com')).toBeNull();
  });

  it('redirects an anonymous direct visit to login without requesting private data', async () => {
    window.history.replaceState(null, '', '/profile');
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back.' });
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(screen.queryByRole('link', { name: 'Profile' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('member profiles', () => {
  const memberId = '487c28a7-f0d2-4fd8-91b6-5ed67b238f9f';
  const commenterId = '1cb0773c-6ada-44b3-8e39-ea6602b1c654';
  const path = `/members/${memberId}`;
  const memberApi = `/api/users/${memberId}`;
  const author = {
    id: memberId,
    firstName: 'Jordan',
    lastName: 'Davis',
    avatarUrl: `profile-avatars/avatars/${memberId}/75ae3610-ac80-4a9b-b393-6f57217f0737.png`,
  };
  const member = { ...author, bio: 'I organize neighborhood cleanups.' };
  const post = {
    id: 'c597c9f7-4c4f-4c71-83aa-866fa418a5ee',
    authorId: memberId,
    author,
    textContent: 'Meet at the park gate.',
    imageReference: null,
    createdAt: '2026-11-17T00:00:00Z',
    likeCount: 0,
    commentCount: 1,
    liked: false,
    saved: false,
  };

  it('links post and comment authors and renders the member’s photo, bio and activity', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const photoSrc = 'blob:member-profile-photo';
    const revoke = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => photoSrc);
        static revokeObjectURL = revoke;
      },
    );
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === memberApi)
        return json({ ...member, email: 'private@example.test' });
      if (url === `${memberApi}/avatar`)
        return new Response(new Blob(['photo'], { type: 'image/png' }), {
          headers: { 'Content-Type': 'image/png' },
        });
      if (url === feedPath || url === homeFeedPath)
        return json({ ...emptyFeed, items: [discoveryPost(post)] });
      if (url === `/api/posts/${post.id}/comments?page=0&size=100`)
        return json({
          items: [
            {
              id: 'comment',
              postId: post.id,
              authorId: commenterId,
              author: {
                id: commenterId,
                firstName: 'Jamie',
                lastName: 'Park',
                avatarUrl: null,
              },
              content: 'I’ll be there.',
              createdAt: post.createdAt,
            },
          ],
          page: 0,
          size: 100,
          hasNext: false,
        });
      throw new Error('Unexpected request');
    });

    const user = userEvent.setup();
    const view = render(<App />);
    const name = await screen.findByRole('link', { name: 'Jordan Davis' });
    expect(name.getAttribute('href')).toBe(path);
    const card = within(name.closest('article')!);
    await user.click(card.getByRole('button', { name: 'Comment' }));
    expect(
      (await card.findByRole('link', { name: 'Jamie Park' })).getAttribute(
        'href',
      ),
    ).toBe(`/members/${commenterId}`);
    expect(card.getByText('JP')).toBeTruthy();
    await user.click(name);
    await screen.findByRole('heading', { name: 'Jordan Davis', level: 1 });
    expect(screen.getByText(member.bio)).toBeTruthy();
    expect(await screen.findByText(post.textContent)).toBeTruthy();
    await waitFor(() =>
      expect(
        view.container
          .querySelector('.profile-avatar img')
          ?.getAttribute('src'),
      ).toBe(photoSrc),
    );
    expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Saved posts' })).toBeNull();
    expect(screen.queryByText('private@example.test')).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      `${memberApi}/avatar`,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );

    view.unmount();
    expect(revoke).toHaveBeenCalledWith(photoSrc);
  });

  it('renders Follow in other profiles’ banners and hides it on your own member route', async () => {
    restore();
    window.history.replaceState(null, '', path);
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me' || url === `/api/users/${id}`)
        return json(profile);
      if (url === memberApi) return json({ ...member, avatarUrl: null });
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === `/api${organizationPath}`) return json(organization);
      if (url === opportunityPath) return json(emptyOpportunities);
      throw new Error(`Unexpected URL ${url}`);
    });

    const { container } = render(<App />);
    await screen.findByRole('heading', { name: 'Jordan Davis', level: 1 });
    const memberFollow = within(
      container.querySelector('.personal-profile-intro')!,
    ).getByRole('button', { name: 'Follow' });
    await waitFor(() => expect(memberFollow).toHaveProperty('disabled', false));
    expect(loadFollowStatus).toHaveBeenCalledWith(
      { kind: 'member', id: memberId },
      'access-token',
      expect.any(AbortSignal),
    );

    act(() => {
      window.history.pushState(null, '', `/members/${id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByRole('heading', { name: 'Sam Example', level: 1 });
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
    expect(loadFollowStatus).toHaveBeenCalledTimes(1);

    act(() => {
      window.history.pushState(null, '', organizationPath);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByRole('heading', { name: organization.name, level: 1 });
    const organizationFollow = within(
      container.querySelector('.organization-intro')!,
    ).getByRole('button', { name: 'Follow' });
    await waitFor(() =>
      expect(organizationFollow).toHaveProperty('disabled', false),
    );
    expect(loadFollowStatus).toHaveBeenCalledWith(
      { kind: 'organization', id: organizationId },
      'access-token',
      expect.any(AbortSignal),
    );
  });

  it('preserves a direct member link through sign-in and explains missing profiles', async () => {
    window.history.replaceState(null, '', path);
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/auth/login') return json(result());
      if (url === '/api/users/me') return json(profile);
      if (url === memberApi) return json({ code: 'MEMBER_NOT_FOUND' }, 404);
      throw new Error('Unexpected request');
    });
    const view = render(<App />);
    await screen.findByLabelText('Email address');
    expect(window.location.pathname).toBe('/login');
    expect(new URLSearchParams(window.location.search).get('next')).toBe(path);
    expect(fetch).not.toHaveBeenCalled();

    view.unmount();
    render(<App />);
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This member profile is unavailable.',
    );
    expect(window.location.pathname).toBe(path);
    expect(
      screen.getByRole('link', { name: 'Back to Home' }).getAttribute('href'),
    ).toBe('/home');
  });
});

describe('shared post pages and author actions', () => {
  const postId = 'c597c9f7-4c4f-4c71-83aa-866fa418a5ee';
  const postRoute = `/posts/${postId}`;
  const postApi = `/api${postRoute}`;
  const imageReference =
    'social-posts/posts/bb73653c-38f9-4137-ad8d-668350f19012.png';
  const original = {
    id: postId,
    authorId: id,
    textContent: 'Meet at the park gate.',
    imageReference: null as string | null,
    createdAt: '2026-11-17T00:00:00Z',
    likeCount: 0,
    commentCount: 1,
    liked: false,
    saved: false,
  };

  async function options(action: string) {
    await userEvent.click(screen.getByRole('button', { name: 'Post options' }));
    await userEvent.click(screen.getByRole('button', { name: action }));
    return within(screen.getByRole('dialog', { name: action }));
  }

  it('returns to a shared post after login and expands its comments', async () => {
    window.history.replaceState(null, '', postRoute);
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/auth/login') return json(result());
      if (url === '/api/users/me') return json(profile);
      if (url === postApi) return json(original);
      if (url === `${postApi}/comments?page=0&size=100`) {
        return json({
          items: [
            {
              id: 'comment-1',
              postId,
              authorId: id,
              content: 'See you there!',
              createdAt: original.createdAt,
            },
          ],
          page: 0,
          size: 100,
          hasNext: false,
        });
      }
      throw new Error('Unexpected request');
    });
    const view = render(<App />);
    await screen.findByLabelText('Email address');
    expect(window.location.pathname).toBe('/login');
    expect(new URLSearchParams(window.location.search).get('next')).toBe(
      postRoute,
    );
    expect(fetch).not.toHaveBeenCalled();
    view.unmount();
    render(<App />);
    await screen.findByLabelText('Email address');
    const user = await fill();
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByText('See you there!');
    expect(window.location.pathname).toBe(postRoute);
    expect(
      screen.getByRole('navigation', { name: 'Main navigation' }),
    ).toBeTruthy();
    const commentBox = screen.getByRole('textbox', { name: 'Write a comment' });
    expect(document.activeElement).not.toBe(commentBox);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalledWith(feedPath, expect.anything());
  });

  it('shows an unavailable message for a deleted link', async () => {
    restore();
    window.history.replaceState(null, '', postRoute);
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(json({ code: 'POST_NOT_FOUND' }, 404));
    render(<App />);
    await screen.findByText('This post is no longer available.');
    expect(
      screen.getByRole('link', { name: 'Back to feed' }).getAttribute('href'),
    ).toBe('/home');
  });

  it('copies a direct link and keeps author controls hidden on someone else’s post', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue(undefined);
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(profile))
      .mockResolvedValueOnce(
        json({
          ...emptyFeed,
          items: [discoveryPost({ ...original, authorId: 'other-user' })],
        }),
      );
    render(<App />);
    await user.click(
      await screen.findByRole('button', { name: 'Post options' }),
    );
    expect(screen.queryByRole('button', { name: 'Edit content' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add image' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete post' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    await screen.findByText('Link copied.');
    expect(writeText).toHaveBeenCalledWith(
      new URL(postRoute, window.location.origin).href,
    );
  });

  it('preselects existing post tags and refreshes the feed after clearing them', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const food = {
      id: 'a739afdb-8ed8-4814-a925-278e88c90855',
      name: 'Food Access',
    };
    vi.mocked(loadInterestCatalog).mockResolvedValue([food]);
    let cleared = false;
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me') return json(profile);
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url === postApi && options?.method === 'PATCH') {
        cleared = true;
        return json({ ...original, interestTags: [] });
      }
      if (url === homeFeedPath)
        return json({
          ...emptyFeed,
          items: [
            discoveryPost({
              ...original,
              interestTags: cleared ? [] : [food],
            }),
          ],
        });
      throw new Error('Unexpected request');
    });
    render(<App />);
    await screen.findByRole('list', { name: 'Post interest tags' });
    const edit = await options('Edit content');
    await userEvent.click(
      edit.getByRole('button', { name: 'Interest tags (1 selected)' }),
    );
    const checkbox = await edit.findByRole<HTMLInputElement>('checkbox', {
      name: food.name,
    });
    expect(checkbox.checked).toBe(true);
    await userEvent.click(checkbox);
    await userEvent.click(edit.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(original.textContent);
    expect(
      screen.queryByRole('list', { name: 'Post interest tags' }),
    ).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      postApi,
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ interestIds: [] }),
      }),
    );
    expect(fetch).toHaveBeenLastCalledWith(homeFeedPath, expect.anything());
  });

  it('edits exact text, disables blank text for text-only posts, and confirms deletion', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    const updated = '  Meet at the south gate.  ';
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      if (url === '/api/users/me') return json(profile);
      if (url === feedPath || url === homeFeedPath)
        return json({ ...emptyFeed, items: [discoveryPost(original)] });
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if (url === postApi && options?.method === 'PATCH')
        return json({ ...original, textContent: updated });
      if (url === postApi && options?.method === 'DELETE')
        return new Response(null, { status: 204 });
      throw new Error(`Unexpected URL ${url}`);
    });
    render(<App />);
    await screen.findByText(original.textContent);
    const edit = await options('Edit content');
    const textbox = edit.getByRole('textbox', { name: 'Post text' });
    await userEvent.clear(textbox);
    expect(
      edit.getByRole<HTMLButtonElement>('button', { name: 'Save changes' })
        .disabled,
    ).toBe(true);
    await userEvent.type(textbox, updated);
    await userEvent.click(edit.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(updated.trim());
    expect(fetch).toHaveBeenLastCalledWith(
      postApi,
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ textContent: updated }),
      }),
    );

    const first = await options('Delete post');
    await userEvent.click(first.getByRole('button', { name: 'Cancel' }));
    expect(fetch).not.toHaveBeenCalledWith(
      postApi,
      expect.objectContaining({ method: 'DELETE' }),
    );
    const deletion = await options('Delete post');
    await userEvent.click(
      deletion.getByRole('button', { name: 'Delete post' }),
    );
    await screen.findByText('Post deleted.');
    expect(screen.queryByText(updated.trim())).toBeNull();
    expect(fetch).toHaveBeenLastCalledWith(
      postApi,
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('adds and replaces an image, clears text with an image, and only permits removal when text exists', async () => {
    restore();
    window.history.replaceState(null, '', '/home');
    auth.storageFrom.mockReturnValue({
      getPublicUrl: () => ({
        data: { publicUrl: 'https://example.test/image.png' },
      }),
    });
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:test-image';
        static revokeObjectURL = vi.fn();
      },
    );
    const withImage = { ...original, imageReference };
    const imageOnly = { ...withImage, textContent: null };
    const updatedImage = {
      ...imageOnly,
      imageReference: imageReference.replace('.png', '.jpg'),
    };
    const updates = [
      withImage,
      imageOnly,
      updatedImage,
      { ...updatedImage, textContent: original.textContent },
      original,
    ];
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(profile);
      if (url === feedPath || url === homeFeedPath)
        return json({ ...emptyFeed, items: [discoveryPost(original)] });
      if (url === globalOpportunityPath) return json(emptyOpportunities);
      if ((url === postApi || url === `${postApi}/image`) && updates.length)
        return json(updates.shift());
      throw new Error(`Unexpected URL ${url}`);
    });
    render(<App />);
    await screen.findByText(original.textContent);
    const add = await options('Add image');
    const image = new File(['png'], 'photo.png', { type: 'image/png' });
    await userEvent.upload(add.getByLabelText('Choose an image'), image);
    await userEvent.click(add.getByRole('button', { name: 'Add image' }));
    await screen.findByRole('img', { name: 'Image attached to this post' });
    const put = vi.mocked(fetch).mock.lastCall;
    expect(put?.[0]).toBe(`${postApi}/image`);
    expect(put?.[1]?.method).toBe('PUT');
    expect(new Headers(put?.[1]?.headers).has('Content-Type')).toBe(false);
    expect((put?.[1]?.body as FormData).get('image')).toBe(image);

    const content = await options('Edit content');
    await userEvent.clear(content.getByRole('textbox', { name: 'Post text' }));
    await userEvent.click(
      content.getByRole('button', { name: 'Save changes' }),
    );
    await waitFor(() =>
      expect(screen.queryByText(original.textContent)).toBeNull(),
    );
    expect(fetch).toHaveBeenLastCalledWith(
      postApi,
      expect.objectContaining({
        method: 'PATCH',
        body: '{"textContent":null}',
      }),
    );

    const replace = await options('Edit image');
    expect(replace.queryByRole('button', { name: 'Remove image' })).toBeNull();
    const replacement = new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' });
    await userEvent.upload(
      replace.getByLabelText('Choose a replacement'),
      replacement,
    );
    await userEvent.click(
      replace.getByRole('button', { name: 'Save changes' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      (vi.mocked(fetch).mock.lastCall?.[1]?.body as FormData).get('image'),
    ).toBe(replacement);

    const restoreText = await options('Edit content');
    await userEvent.type(
      restoreText.getByRole('textbox', { name: 'Post text' }),
      original.textContent,
    );
    await userEvent.click(
      restoreText.getByRole('button', { name: 'Save changes' }),
    );
    await screen.findByText(original.textContent);
    const remove = await options('Edit image');
    await userEvent.click(remove.getByRole('button', { name: 'Remove image' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('img', { name: 'Image attached to this post' }),
      ).toBeNull(),
    );
    expect(fetch).toHaveBeenLastCalledWith(
      `${postApi}/image`,
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});

describe('deleting a comment', () => {
  const postId = 'f13820e2-6a20-4b96-8632-af53ab63a6eb';
  const commentId = '5d1c9b79-f40d-4700-87fc-23fa56fcd61a';
  const postPath = `/api/posts/${postId}`;
  const commentPath = `${postPath}/comments/${commentId}`;
  const post = {
    id: postId,
    authorId: 'other-user',
    textContent: 'Park cleanup photos',
    imageReference: null,
    createdAt: '2026-11-17T00:00:00Z',
    likeCount: 0,
    commentCount: 2,
    liked: false,
    saved: false,
  };
  const own = {
    id: commentId,
    postId,
    authorId: id,
    content: 'I can bring gloves.',
    createdAt: post.createdAt,
  };
  const other = {
    ...own,
    id: 'another-comment',
    authorId: post.authorId,
    content: 'Thank you for helping!',
  };

  it.each([
    { role: null, manageOrganization: false, allowed: true },
    { role: 'OWNER', manageOrganization: true, allowed: true },
    { role: 'ADMIN', manageOrganization: true, allowed: true },
    { role: 'OWNER', manageOrganization: false, allowed: false },
  ])(
    'uses post moderation permissions for $role',
    async ({ role, manageOrganization, allowed }) => {
      restore();
      window.history.replaceState(null, '', `/posts/${postId}`);
      const viewer = {
        ...profile,
        organizationId:
          role === null ? null : manageOrganization ? organizationId : id,
        organizationRole: role,
      };
      const moderatedPost =
        role === null
          ? { ...post, authorId: id }
          : {
              ...post,
              authorId:
                role === 'OWNER' && !manageOrganization ? id : post.authorId,
              organizationId,
              authorType: 'ORGANIZATION',
              organization: { id: organizationId, name: organization.name },
            };
      const otherPath = `${postPath}/comments/${other.id}`;
      vi.mocked(fetch).mockImplementation(async (url, options) => {
        if (url === '/api/users/me') return json(viewer);
        if (url === postPath) return json(moderatedPost);
        if (url === `${postPath}/comments?page=0&size=100`)
          return json({
            items: [other, own],
            page: 0,
            size: 100,
            hasNext: false,
          });
        if (url === otherPath && options?.method === 'DELETE')
          return new Response(null, { status: 204 });
        throw new Error(`Unexpected URL ${url}`);
      });

      const user = userEvent.setup();
      render(<App />);
      const row = within(
        (await screen.findByText(other.content)).closest('li')!,
      );
      const menu = row.queryByRole('button', { name: 'Comment options' });
      if (!allowed) {
        expect(menu).toBeNull();
        expect(fetch).not.toHaveBeenCalledWith(otherPath, expect.anything());
        return;
      }
      await user.click(menu!);
      await user.click(screen.getByRole('button', { name: 'Delete comment' }));
      const dialog = within(
        screen.getByRole('dialog', { name: 'Delete comment' }),
      );
      expect(fetch).not.toHaveBeenCalledWith(otherPath, expect.anything());
      await user.click(dialog.getByRole('button', { name: 'Delete comment' }));

      await screen.findByText('Comment deleted.');
      expect(screen.queryByText(other.content)).toBeNull();
      expect(screen.getByText('0 likes · 1 comment')).toBeTruthy();
      expect(fetch).toHaveBeenCalledWith(
        otherPath,
        expect.objectContaining({ method: 'DELETE' }),
      );
    },
  );

  it.each([
    [204, 'Comment deleted.'],
    [404, 'This comment is no longer available.'],
  ])(
    'offers removal only on your own comment and reconciles a %s response',
    async (status, message) => {
      restore();
      window.history.replaceState(null, '', `/posts/${postId}`);
      vi.mocked(fetch)
        .mockResolvedValueOnce(json(profile))
        .mockResolvedValueOnce(json(post))
        .mockResolvedValueOnce(
          json({ items: [other, own], page: 0, size: 100, hasNext: false }),
        )
        .mockResolvedValueOnce(
          status === 204
            ? new Response(null, { status })
            : json({ code: 'COMMENT_NOT_FOUND' }, status),
        );
      render(<App />);
      const otherComment = (await screen.findByText(other.content)).closest(
        'li',
      )!;
      expect(
        within(otherComment).queryByRole('button', { name: 'Comment options' }),
      ).toBeNull();
      const button = screen.getByRole('button', { name: 'Comment options' });
      await userEvent.click(button);
      expect(screen.queryByRole('button', { name: 'Edit comment' })).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: 'Delete comment' }),
      );
      const dialog = screen.getByRole('dialog', { name: 'Delete comment' });
      const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
      expect(document.activeElement).toBe(cancel);
      await userEvent.click(cancel);
      await waitFor(() => expect(document.activeElement).toBe(button));
      expect(fetch).not.toHaveBeenCalledWith(commentPath, expect.anything());

      await userEvent.click(button);
      await userEvent.click(
        screen.getByRole('button', { name: 'Delete comment' }),
      );
      const confirm = screen.getByRole('dialog', { name: 'Delete comment' });
      await userEvent.click(
        within(confirm).getByRole('button', { name: 'Delete comment' }),
      );
      await screen.findByText(message);
      expect(screen.queryByText(own.content)).toBeNull();
      expect(screen.getByText(other.content)).toBeTruthy();
      expect(screen.getByText('0 likes · 1 comment')).toBeTruthy();
      expect(fetch).toHaveBeenLastCalledWith(
        commentPath,
        expect.objectContaining({
          method: 'DELETE',
          headers: expect.objectContaining({
            Authorization: 'Bearer access-token',
          }),
        }),
      );
    },
  );
});

describe('organization event attendee lists', () => {
  const event = {
    id: '91b9ac94-88ea-4053-9320-c776050b1f25',
    organizationId,
    creatorId: id,
    title: 'Piedmont Park Cleanup',
    description: 'Pick up litter by the trails.',
    location: 'Piedmont Park, Atlanta',
    eventStart: '2099-01-16T14:00:00Z',
    eventEnd: '2099-01-16T17:00:00Z',
    createdAt: organization.createdAt,
    imageUrl: null,
    registrationType: 'INTERNAL',
    registrationUrl: null,
  };
  const external = {
    ...event,
    id: '1b358d50-5a10-4c7e-a086-095a2300f04c',
    title: 'Native Planting Day',
    registrationType: 'EXTERNAL',
    registrationUrl: 'https://example.org/register',
  };
  const attendee = {
    id: '82ba282f-4d14-4548-8550-d95d15ae9b84',
    userId: id,
    firstName: 'Alex',
    lastName: 'Volunteer',
    registeredAt: organization.createdAt,
  };
  const roster = (page: number) =>
    `/api/organizations/me/opportunities/${event.id}/registrations?page=${page}&size=20`;
  const viewLabel = `View attendees for ${event.title}`;

  function openPage({
    path = organizationPath,
    account = { ...profile, organizationId, organizationRole: 'OWNER' },
    registeredOrganization = organizationId,
    respond = () => json({ items: [], page: 0, size: 20, hasNext: false }),
  }: {
    path?: string;
    account?: object;
    registeredOrganization?: string;
    respond?: (url: string) => Response | Promise<Response>;
  } = {}) {
    restore();
    window.history.replaceState(null, '', path);
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === '/api/users/me') return json(account);
      if (url === feedPath || url === homeFeedPath) return json(emptyFeed);
      if (url === `/api${organizationPath}`) return json(organization);
      if (url === globalOpportunityPath)
        return json({
          ...emptyOpportunities,
          items: [event, external].map((item) => ({
            ...item,
            organizationName: organization.name,
          })),
        });
      if (url === opportunityPath)
        return json({ ...emptyOpportunities, items: [event, external] });
      if (url === `/api/opportunities/${event.id}/registrations/me`)
        return json({
          eventId: event.id,
          registered: false,
          registration: null,
        });
      if (url === '/api/users/me/registrations?page=0&size=100') {
        return json({
          items: [
            {
              ...event,
              id: attendee.id,
              eventId: event.id,
              organizationId: registeredOrganization,
              registeredAt: attendee.registeredAt,
            },
          ],
          page: 0,
          size: 100,
          hasNext: false,
        });
      }
      if (typeof url === 'string' && (url === roster(0) || url === roster(1)))
        return respond(url);
      throw new Error('Unexpected request');
    });
    render(<App />);
  }

  it('loads the owner’s attendee list on demand and retries a failed next page', async () => {
    let failOnce = true;
    openPage({
      respond: (url) => {
        if (url === roster(0))
          return json({ items: [attendee], page: 0, size: 20, hasNext: true });
        if (failOnce) {
          failOnce = false;
          return json({ code: 'REGISTRATION_UNAVAILABLE' }, 503);
        }
        return json({
          items: [
            attendee,
            {
              ...attendee,
              id: 'second-registration',
              firstName: 'Jo',
              lastName: 'Rivera',
            },
          ],
          page: 1,
          size: 20,
          hasNext: false,
        });
      },
    });
    const trigger = await screen.findByRole('button', { name: viewLabel });
    const card = trigger.closest('li')!;
    await within(card).findByRole('button', { name: 'Register' });
    expect(
      screen.queryByRole('button', {
        name: `View attendees for ${external.title}`,
      }),
    ).toBeNull();
    expect(fetch).not.toHaveBeenCalledWith(roster(0), expect.anything());

    await userEvent.click(trigger);
    const dialog = within(screen.getByRole('dialog', { name: 'Attendees' }));
    expect(dialog.getByText(event.title)).toBeTruthy();
    const name = await dialog.findByRole('link', { name: 'Alex Volunteer' });
    expect(name.getAttribute('href')).toBe(`/members/${attendee.userId}`);
    expect(name.closest('li')?.querySelector('time')?.dateTime).toBe(
      attendee.registeredAt,
    );
    expect(fetch).toHaveBeenCalledWith(
      roster(0),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
        }),
      }),
    );
    await userEvent.click(dialog.getByRole('button', { name: 'Load more' }));
    await dialog.findByText('Couldn’t load attendees.');
    expect(dialog.getByText('Alex Volunteer')).toBeTruthy();
    await userEvent.click(dialog.getByRole('button', { name: 'Try again' }));
    await dialog.findByText('Jo Rivera');
    expect(dialog.getAllByText('Alex Volunteer')).toHaveLength(1);
    expect(dialog.queryByRole('button', { name: 'Load more' })).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it.each([
    { ...profile, role: 'ADMIN' },
    { ...profile, organizationId: id, organizationRole: 'OWNER' },
  ])(
    'hides attendee access from viewers outside the organizing organization',
    async (account) => {
      openPage({ account });
      await screen.findByRole('heading', { name: event.title });
      expect(screen.queryByRole('button', { name: viewLabel })).toBeNull();
      expect(fetch).not.toHaveBeenCalledWith(roster(0), expect.anything());
    },
  );

  it.each(['/home', '/events'])(
    'shows a matching admin the list from %s event details and returns focus',
    async (path) => {
      openPage({
        path,
        account: { ...profile, organizationId, organizationRole: 'ADMIN' },
      });
      await userEvent.click(
        await screen.findByRole('button', {
          name:
            path === '/home'
              ? `Take a look at ${event.title}`
              : new RegExp(event.title),
        }),
      );
      const detailDialog = screen.getByRole('dialog', { name: event.title });
      const trigger = within(detailDialog).getByRole('button', {
        name: viewLabel,
      });
      expect(fetch).not.toHaveBeenCalledWith(roster(0), expect.anything());
      await userEvent.click(trigger);
      const attendees = screen.getByRole('dialog', { name: 'Attendees' });
      await within(attendees).findByText('No registrations yet.');
      fireEvent(
        attendees,
        new Event('cancel', { cancelable: true, bubbles: true }),
      );
      expect(screen.queryByRole('dialog', { name: 'Attendees' })).toBeNull();
      expect(screen.getByRole('dialog', { name: event.title })).toBe(
        detailDialog,
      );
      await waitFor(() => expect(document.activeElement).toBe(trigger));
    },
  );

  it('hides attendee access in My Events for a manager registered with a different organizer', async () => {
    openPage({
      path: '/events',
      account: { ...profile, organizationId, organizationRole: 'ADMIN' },
      registeredOrganization: id,
    });
    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(event.title) }),
    );
    const detailDialog = screen.getByRole('dialog', { name: event.title });
    expect(
      within(detailDialog).queryByRole('button', { name: viewLabel }),
    ).toBeNull();
  });

  it('clears attendee names if a later page is refused by the backend', async () => {
    openPage({
      respond: (url) =>
        url === roster(0)
          ? json({ items: [attendee], page: 0, size: 20, hasNext: true })
          : json({ code: 'FORBIDDEN' }, 403),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: viewLabel }),
    );
    const dialog = within(screen.getByRole('dialog', { name: 'Attendees' }));
    await dialog.findByText('Alex Volunteer');
    await userEvent.click(dialog.getByRole('button', { name: 'Load more' }));
    await dialog.findByText(
      'You don’t have permission to view attendees for this event.',
    );
    expect(dialog.queryByText('Alex Volunteer')).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
