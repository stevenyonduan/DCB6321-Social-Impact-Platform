import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Header, Footer } from './components/Shell';
import { Landing } from './pages/Landing';
import { EmailVerificationForm } from './components/EmailVerificationForm';
import { Account } from './pages/Account';
import { ProfilePage } from './pages/Profile';
import { OrganizationPage } from './pages/Organization';
import { useAccount } from './auth/useAccount';
import { OwnAvatarContext, useOwnAvatar } from './auth/ownAvatar';
import type { Page } from './navigation';
import {
  getPage,
  isAccountPage,
  isMemberPage,
  isOrganizationPage,
  isPostPage,
  NavigationContext,
} from './navigation';

const SearchPage = lazy(() =>
  import('./pages/Search').then(({ SearchPage }) => ({ default: SearchPage })),
);

const MyEvents = lazy(() =>
  import('./pages/MyEvents').then(({ MyEvents }) => ({ default: MyEvents })),
);
const MyHours = lazy(() =>
  import('./pages/MyHours').then(({ MyHours }) => ({ default: MyHours })),
);
const Home = lazy(() =>
  import('./pages/Home').then(({ Home }) => ({ default: Home })),
);
const SavedPosts = lazy(() =>
  import('./pages/SavedPosts').then(({ SavedPosts }) => ({
    default: SavedPosts,
  })),
);
const PostDetail = lazy(() =>
  import('./pages/PostDetail').then(({ PostDetail }) => ({
    default: PostDetail,
  })),
);

const MemberProfile = lazy(() =>
  import('./pages/MemberProfile').then(({ MemberProfile }) => ({
    default: MemberProfile,
  })),
);

const pageTitles: Record<
  Exclude<
    Page,
    `organizations/${string}` | `posts/${string}` | `members/${string}`
  >,
  string
> = {
  landing: 'Making Service Social',
  login: 'Welcome back',
  signup: 'Join the community',
  'verify-email': 'Verify your email',
  home: 'Your community',
  search: 'Search',
  events: 'My Events',
  'events/hours': 'My Hours',
  profile: 'Profile',
  'profile/saved-posts': 'Saved posts',
};

function pageAfterSignIn() {
  const requested = new URLSearchParams(window.location.search).get('next');
  const route = requested?.startsWith('/') ? requested.slice(1) : '';
  return isPostPage(route) ||
    isMemberPage(route) ||
    route === 'search' ||
    route === 'events/hours'
    ? route
    : undefined;
}

function accountPath(mode: 'login' | 'signup' | 'verify-email', page: string) {
  return `/${mode}?${new URLSearchParams({ next: `/${page}` })}`;
}

type SearchVisit = { query: string; id: string; ownerId: string };

function currentSearchVisit(): SearchVisit | undefined {
  const visit = window.history.state?.directorySearch;
  if (
    typeof visit?.query === 'string' &&
    typeof visit.id === 'string' &&
    typeof visit.ownerId === 'string'
  )
    return { query: visit.query, id: visit.id, ownerId: visit.ownerId };
}

export default function App() {
  const [page, setPage] = useState<Page>(() => getPage());
  const [searchVisit, setSearchVisit] = useState(currentSearchVisit);
  const {
    state,
    signIn,
    finishSignup,
    logout,
    expireSession,
    retry,
    replaceProfile,
  } = useAccount();
  const avatar = useOwnAvatar(
    state.status === 'ready' ? state : undefined,
    expireSession,
  );
  const main = useRef<HTMLElement>(null);
  const ownSearch =
    state.status === 'ready' && searchVisit?.ownerId === state.profile.id
      ? searchVisit
      : undefined;
  const accountPage = isAccountPage(page);
  const redirectToLogin = accountPage && state.status === 'anonymous';
  const visiblePage = redirectToLogin ? 'login' : page;
  const returnPage =
    isPostPage(page) ||
    isMemberPage(page) ||
    page === 'search' ||
    page === 'events/hours'
      ? page
      : page === 'login' || page === 'signup' || page === 'verify-email'
        ? pageAfterSignIn()
        : undefined;

  useEffect(() => {
    const onPopState = () => {
      const next = getPage();
      setPage(next);
      if (next === 'search') setSearchVisit(currentSearchVisit());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (redirectToLogin) {
      window.history.replaceState(
        null,
        '',
        returnPage ? accountPath('login', returnPage) : '/login',
      );
    }
    const title = isOrganizationPage(visiblePage)
      ? 'Organization profile'
      : isPostPage(visiblePage)
        ? 'Post'
        : isMemberPage(visiblePage)
          ? 'Member profile'
          : pageTitles[visiblePage];
    document.title = `${title} | SOWCIAL`;
    main.current?.focus();
    window.scrollTo(0, 0);
  }, [redirectToLogin, returnPage, state.status, visiblePage]);

  function navigate(next: Page) {
    const path =
      (next === 'login' || next === 'signup' || next === 'verify-email') &&
      returnPage
        ? accountPath(next, returnPage)
        : next === 'landing'
          ? '/'
          : `/${next}`;
    window.history.pushState(null, '', path);
    setPage(next);
  }

  function startSearch(query: string) {
    if (state.status !== 'ready') return;
    const visit = {
      query,
      id: window.crypto.randomUUID(),
      ownerId: state.profile.id,
    };
    if (page === 'search') {
      window.history.replaceState({ directorySearch: visit }, '', '/search');
      main.current?.focus();
    } else {
      window.history.pushState({ directorySearch: visit }, '', '/search');
      setPage('search');
    }
    setSearchVisit(visit);
  }

  const content = (
    <NavigationContext value={navigate}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <Header
        page={visiblePage}
        account={
          state.status === 'ready'
            ? { ...state, onUnauthorized: expireSession }
            : undefined
        }
        onSearch={startSearch}
        onLogout={() => {
          void logout().then(() => {
            setSearchVisit(undefined);
            navigate('landing');
          });
        }}
      />
      <main id="main-content" ref={main} tabIndex={-1}>
        {visiblePage === 'landing' && <Landing />}
        {state.message && state.status !== 'error' && (
          <p className="content-width form-error" role="status">
            {state.message}
          </p>
        )}
        {visiblePage === 'verify-email' && <EmailVerificationForm />}
        {(visiblePage === 'login' || visiblePage === 'signup') &&
          state.status !== 'signing-out' && (
            <Account
              key={visiblePage}
              mode={visiblePage}
              onCompleteSignup={async (email, code, signal) => {
                const signedIn = await finishSignup(email, code, signal);
                if (signedIn && !signal.aborted) navigate('home');
                return signedIn;
              }}
              onEnter={async (input, signal) => {
                await signIn(visiblePage, input, signal);
                if (!signal.aborted && visiblePage === 'login')
                  navigate(
                    returnPage ??
                      (isOrganizationPage(page) ||
                      page === 'events' ||
                      page === 'profile/saved-posts'
                        ? page
                        : 'home'),
                  );
              }}
            />
          )}
        {(accountPage && state.status === 'loading') ||
        state.status === 'signing-out' ? (
          <section className="account-section" role="status">
            {state.status === 'signing-out'
              ? 'Signing out…'
              : 'Loading your profile…'}
          </section>
        ) : null}
        {accountPage && state.status === 'error' && (
          <section className="account-section">
            <div className="account-card">
              <p role="alert">{state.message}</p>
              <button className="button primary" onClick={retry}>
                Try again
              </button>
            </div>
          </section>
        )}
        {(visiblePage === 'home' || visiblePage === 'profile/saved-posts') &&
          state.status === 'ready' && (
            <Suspense
              fallback={
                <section className="account-section" role="status">
                  Loading posts…
                </section>
              }
            >
              {visiblePage === 'home' ? (
                <Home
                  key={state.profile.id}
                  account={{ ...state, onUnauthorized: expireSession }}
                />
              ) : (
                <SavedPosts
                  key={state.profile.id}
                  account={{ ...state, onUnauthorized: expireSession }}
                />
              )}
            </Suspense>
          )}
        {state.status === 'ready' &&
          (visiblePage === 'search' || ownSearch) && (
            <Suspense
              fallback={
                visiblePage === 'search' ? (
                  <p className="content-width" role="status">
                    Loading search…
                  </p>
                ) : null
              }
            >
              <SearchPage
                key={`${state.profile.id}/${ownSearch?.id ?? ''}`}
                active={visiblePage === 'search'}
                query={ownSearch?.query ?? ''}
                onSearch={startSearch}
                account={{ ...state, onUnauthorized: expireSession }}
              />
            </Suspense>
          )}
        {visiblePage === 'events' && state.status === 'ready' && (
          <Suspense
            fallback={
              <section className="account-section" role="status">
                Loading your events…
              </section>
            }
          >
            <MyEvents
              key={state.profile.id}
              profile={state.profile}
              accessToken={state.accessToken}
              onUnauthorized={expireSession}
            />
          </Suspense>
        )}
        {visiblePage === 'events/hours' && state.status === 'ready' && (
          <Suspense
            fallback={
              <p className="content-width" role="status">
                Loading your hours…
              </p>
            }
          >
            <MyHours
              key={state.profile.id}
              accessToken={state.accessToken}
              onUnauthorized={expireSession}
            />
          </Suspense>
        )}
        {isPostPage(visiblePage) && state.status === 'ready' && (
          <Suspense
            fallback={
              <p className="content-width" role="status">
                Loading post…
              </p>
            }
          >
            <PostDetail
              key={`${state.profile.id}/${visiblePage}`}
              id={visiblePage.slice('posts/'.length).toLowerCase()}
              account={{ ...state, onUnauthorized: expireSession }}
            />
          </Suspense>
        )}
        {isMemberPage(visiblePage) && state.status === 'ready' && (
          <Suspense
            fallback={
              <p className="content-width" role="status">
                Loading member profile…
              </p>
            }
          >
            <MemberProfile
              key={`${state.profile.id}/${visiblePage}`}
              id={visiblePage.slice('members/'.length).toLowerCase()}
              account={{ ...state, onUnauthorized: expireSession }}
            />
          </Suspense>
        )}
        {visiblePage === 'profile' && state.status === 'ready' && (
          <ProfilePage
            key={state.profile.id}
            profile={state.profile}
            accessToken={state.accessToken}
            onUnauthorized={expireSession}
            onRefresh={retry}
            onProfileUpdated={(profile, section) =>
              replaceProfile(profile, state.accessToken, section)
            }
            onOrganizationCreated={(id) => {
              retry();
              navigate(`organizations/${id}`);
            }}
          />
        )}
        {isOrganizationPage(visiblePage) && state.status === 'ready' && (
          <OrganizationPage
            key={visiblePage}
            id={visiblePage.slice('organizations/'.length).toLowerCase()}
            account={state.profile}
            accessToken={state.accessToken}
            onUnauthorized={expireSession}
          />
        )}
      </main>
      <Footer showTagline={visiblePage !== 'landing'} />
    </NavigationContext>
  );
  return <OwnAvatarContext value={avatar}>{content}</OwnAvatarContext>;
}
