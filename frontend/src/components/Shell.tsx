import { useId, useRef, useState } from 'react';
import { ArrowUpRight, LogOut, Search, X } from 'lucide-react';
import { SearchForm } from './SearchForm';
import type { CommunityAccount } from './CommunityPost';
import logo from '../assets/sowcial/wordmark.svg';
import { PageLink } from '../components/PageLink';
import type { Page } from '../navigation';
import { isAccountPage } from '../navigation';

export function Header({
  page,
  account,
  onLogout,
  onSearch,
}: {
  page: Page;
  account?: CommunityAccount;
  onLogout: () => void;
  onSearch: (query: string) => void;
}) {
  return (
    <header className="site-header">
      <div className="header-inner">
        {page !== 'landing' && (
          <PageLink
            page={account ? 'home' : 'landing'}
            className="brand"
            aria-label={account ? 'SOWCIAL feed' : 'SOWCIAL home'}
          >
            <img src={logo} alt="" width="1938" height="600" />
          </PageLink>
        )}
        {account && isAccountPage(page) && page !== 'search' && (
          <HeaderSearch key={page} account={account} onSearch={onSearch} />
        )}
        <nav
          aria-label="Main navigation"
          className={page === 'landing' ? 'landing-nav' : undefined}
        >
          {page === 'landing' ? (
            <>
              <a className="section-link" href="#how-it-works">
                How it works
              </a>
              <PageLink page="login" className="text-link">
                Log in
              </PageLink>
              <PageLink page="signup" className="button primary">
                Join SOWCIAL <ArrowUpRight aria-hidden="true" />
              </PageLink>
            </>
          ) : isAccountPage(page) ? (
            <>
              <div className="account-nav-links">
                <PageLink
                  page="home"
                  aria-current={page === 'home' ? 'page' : undefined}
                >
                  Feed
                </PageLink>
                <PageLink
                  page="events"
                  aria-current={
                    page === 'events'
                      ? 'page'
                      : page === 'events/hours'
                        ? 'location'
                        : undefined
                  }
                >
                  Events
                </PageLink>
                <PageLink
                  page="profile"
                  aria-current={
                    page === 'profile'
                      ? 'page'
                      : page === 'profile/saved-posts'
                        ? 'location'
                        : undefined
                  }
                >
                  Profile
                </PageLink>
              </div>
              <button className="text-link logout" onClick={onLogout}>
                Log out <LogOut aria-hidden="true" />
              </button>
            </>
          ) : null}
        </nav>
      </div>
    </header>
  );
}

function HeaderSearch({
  account,
  onSearch,
}: {
  account: CommunityAccount;
  onSearch: (query: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const close = () => {
    setExpanded(false);
    toggle.current?.focus();
  };

  return (
    <>
      <button
        type="button"
        className="header-search-toggle"
        ref={toggle}
        aria-expanded={expanded}
        aria-controls={panel}
        aria-label={expanded ? 'Close search' : 'Open search'}
        onClick={() => {
          if (expanded) close();
          else {
            setExpanded(true);
            requestAnimationFrame(() => input.current?.focus());
          }
        }}
      >
        {expanded ? <X aria-hidden="true" /> : <Search aria-hidden="true" />}
      </button>
      <div
        id={panel}
        className={
          expanded ? 'header-search header-search-open' : 'header-search'
        }
        onKeyDown={(event) => {
          if (
            expanded &&
            !event.defaultPrevented &&
            event.key === 'Escape' &&
            !(event.target instanceof Element && event.target.closest('dialog'))
          ) {
            event.preventDefault();
            close();
          }
        }}
      >
        <SearchForm inputRef={input} onSearch={onSearch} account={account} />
      </div>
    </>
  );
}

export function Footer({ showTagline }: { showTagline: boolean }) {
  return (
    <footer className="site-footer">
      <div>
        <span>
          <strong>SOWCIAL</strong>
          {showTagline && (
            <span className="footer-tag">Connect. Serve. Impact.</span>
          )}
        </span>
      </div>
    </footer>
  );
}
