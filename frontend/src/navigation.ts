import { createContext } from 'react';

type OrganizationPage = `organizations/${string}`;
type MemberPage = `members/${string}`;
export type PostPage = `posts/${string}`;
export type Page =
  | 'landing'
  | 'login'
  | 'signup'
  | 'verify-email'
  | 'home'
  | 'search'
  | 'events'
  | 'events/hours'
  | 'profile'
  | 'profile/saved-posts'
  | OrganizationPage
  | MemberPage
  | PostPage;
export const NavigationContext = createContext<(page: Page) => void>(() => {});

export function isOrganizationPage(page: string): page is OrganizationPage {
  return /^organizations\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(
    page,
  );
}

export function isPostPage(page: string): page is PostPage {
  return /^posts\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(page);
}

export function isMemberPage(page: string): page is MemberPage {
  return /^members\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(page);
}

export function isAccountPage(page: Page) {
  return (
    page === 'home' ||
    page === 'search' ||
    page === 'events' ||
    page === 'events/hours' ||
    page === 'profile' ||
    page === 'profile/saved-posts' ||
    isOrganizationPage(page) ||
    isMemberPage(page) ||
    isPostPage(page)
  );
}

export function getPage(): Page {
  const path = window.location.pathname.replace(/\/$/, '');
  if (path === '/login') return 'login';
  if (path === '/signup') return 'signup';
  if (path === '/verify-email') return 'verify-email';
  if (path === '/home') return 'home';
  if (path === '/search') return 'search';
  if (path === '/events') return 'events';
  if (path === '/events/hours') return 'events/hours';
  if (path === '/profile') return 'profile';
  if (path === '/profile/saved-posts') return 'profile/saved-posts';
  const route = path.slice(1);
  if (isOrganizationPage(route) || isPostPage(route) || isMemberPage(route))
    return route;
  return 'landing';
}
