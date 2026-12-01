import { useEffect, useId, useRef, useState } from 'react';
import { ApiError } from '../api/auth';
import { memberName } from '../api/members';
import type { GlobalOpportunity } from '../api/opportunities';
import {
  searchCategories,
  searchCategoryLabels,
  searchDirectory,
  type SearchCategory,
} from '../api/search';
import type { CommunityAccount } from '../components/CommunityPost';
import { MemberAvatar } from '../components/MemberAvatar';
import { MemberNameLink } from '../components/MemberNameLink';
import { PageLink } from '../components/PageLink';
import { SearchForm } from '../components/SearchForm';
import { UpcomingOpportunityDetails } from '../components/UpcomingOpportunityDetails';

const startsAt = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

type Hits = Awaited<ReturnType<typeof searchDirectory>>['items'];

type SearchView = {
  category: SearchCategory;
  items: Hits;
  request?: { page: number };
  nextPage?: number;
  failure?: { page: number; invalid: boolean };
};

export function SearchPage({
  query,
  active,
  account,
  onSearch,
}: {
  query: string;
  active: boolean;
  account: CommunityAccount;
  onSearch: (query: string) => void;
}) {
  const { accessToken, onUnauthorized } = account;
  const [view, setView] = useState<SearchView>(() => ({
    category: 'opportunities',
    items: [],
    request: query ? { page: 0 } : undefined,
  }));
  const { category, request, failure, nextPage } = view;
  const tabsId = useId();
  const tabs = useRef<Partial<Record<SearchCategory, HTMLButtonElement>>>({});

  useEffect(() => {
    if (!active || !request) return;
    const controller = new AbortController();
    void searchDirectory(
      category,
      query,
      request.page,
      accessToken,
      controller.signal,
    ).then(
      ({ items, hasNext }) => {
        if (controller.signal.aborted) return;
        setView((current) => {
          if (current.request !== request) return current;
          const byId = new Map(current.items.map((hit) => [hit.item.id, hit]));
          for (const hit of items)
            if (!byId.has(hit.item.id)) byId.set(hit.item.id, hit);
          return {
            category,
            items: Array.from(byId.values()),
            nextPage:
              hasNext && request.page < 10000 ? request.page + 1 : undefined,
          };
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          onUnauthorized();
          return;
        }
        setView((current) =>
          current.request === request
            ? {
                ...current,
                request: undefined,
                failure: {
                  page: request.page,
                  invalid: error instanceof ApiError && error.status === 400,
                },
              }
            : current,
        );
      },
    );
    return () => controller.abort();
  }, [accessToken, active, category, onUnauthorized, query, request]);

  if (!active) return null;

  function select(next: SearchCategory) {
    if (next !== category)
      setView({ category: next, items: [], request: { page: 0 } });
  }

  function loadPage(page: number) {
    setView((current) =>
      current.request
        ? current
        : { ...current, request: { page }, failure: undefined },
    );
  }

  return (
    <section
      className="content-width search-page"
      aria-labelledby="search-title"
    >
      <h1 id="search-title">Search</h1>
      <SearchForm initialQuery={query} onSearch={onSearch} account={account} />
      {query && (
        <>
          <div
            className="search-tabs"
            role="tablist"
            aria-label="Search categories"
          >
            {searchCategories.map((tab, index) => (
              <button
                key={tab}
                id={`${tabsId}-${tab}`}
                ref={(element) => {
                  if (element) tabs.current[tab] = element;
                }}
                type="button"
                role="tab"
                aria-selected={tab === category}
                aria-controls={`${tabsId}-panel-${tab}`}
                tabIndex={tab === category ? 0 : -1}
                onClick={() => select(tab)}
                onKeyDown={(event) => {
                  let nextIndex: number;
                  const count = searchCategories.length;
                  switch (event.key) {
                    case 'ArrowLeft':
                      nextIndex = (index + count - 1) % count;
                      break;
                    case 'ArrowRight':
                      nextIndex = (index + 1) % count;
                      break;
                    case 'Home':
                      nextIndex = 0;
                      break;
                    case 'End':
                      nextIndex = count - 1;
                      break;
                    default:
                      return;
                  }
                  event.preventDefault();
                  const next = searchCategories[nextIndex];
                  tabs.current[next]?.focus();
                  select(next);
                }}
              >
                {searchCategoryLabels[tab]}
              </button>
            ))}
          </div>
          {searchCategories.map((tab) => (
            <div
              key={tab}
              role="tabpanel"
              id={`${tabsId}-panel-${tab}`}
              aria-labelledby={`${tabsId}-${tab}`}
              hidden={tab !== category}
            >
              {tab === category && (
                <>
                  <SearchResults items={view.items} account={account} />
                  {request && (
                    <p className="search-feedback" role="status">
                      Searching {category}…
                    </p>
                  )}
                  {failure && (
                    <div className="search-feedback">
                      <p className="form-error" role="alert">
                        {failure.invalid
                          ? 'This search term is invalid. Try changing it.'
                          : 'Couldn’t load search results.'}
                      </p>
                      {!failure.invalid && (
                        <button
                          className="button dialog-cancel"
                          type="button"
                          onClick={() => loadPage(failure.page)}
                        >
                          Try again
                        </button>
                      )}
                    </div>
                  )}
                  {!request && !failure && !view.items.length && (
                    <p className="search-feedback" role="status">
                      No {category} found for “{query}”.
                    </p>
                  )}
                  {!failure && nextPage !== undefined && (
                    <button
                      className="button dialog-cancel"
                      type="button"
                      disabled={Boolean(request)}
                      onClick={() => loadPage(nextPage)}
                    >
                      Load more
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function SearchResults({
  items,
  account,
}: {
  items: Hits;
  account: CommunityAccount;
}) {
  const [selected, setSelected] = useState<GlobalOpportunity>();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!items.length) return null;

  return (
    <>
      <ul className="search-results">
        {items.map((hit) => (
          <li className="profile-card search-result" key={hit.item.id}>
            {hit.category === 'opportunities' ? (
              <>
                <h2>
                  <button
                    className="search-result-link"
                    type="button"
                    onClick={(event) => {
                      trigger.current = event.currentTarget;
                      setSelected(hit.item);
                    }}
                  >
                    {hit.item.title}
                  </button>
                </h2>
                <p>{hit.item.organizationName}</p>
                <p className="search-result-meta">
                  <time dateTime={hit.item.eventStart}>
                    {startsAt.format(new Date(hit.item.eventStart))}
                  </time>
                  {' · '}
                  {hit.item.location}
                </p>
                <p className="search-result-description">
                  {hit.item.description}
                </p>
              </>
            ) : hit.category === 'organizations' ? (
              <>
                <h2>
                  <PageLink
                    className="search-result-link"
                    page={`organizations/${hit.item.id.toLowerCase()}`}
                  >
                    {hit.item.name}
                  </PageLink>
                </h2>
                {hit.item.description && (
                  <p className="search-result-description">
                    {hit.item.description}
                  </p>
                )}
              </>
            ) : (
              <div className="search-result-member">
                <MemberAvatar
                  as="span"
                  member={hit.item}
                  accessToken={account.accessToken}
                  className="person-avatar community-avatar"
                />
                <div>
                  <h2>
                    <MemberNameLink
                      id={hit.item.id.toLowerCase()}
                      own={hit.item.id === account.profile.id}
                    >
                      {memberName(hit.item) || 'Community member'}
                    </MemberNameLink>
                  </h2>
                  {hit.item.bio && (
                    <p className="search-result-description">{hit.item.bio}</p>
                  )}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {selected && (
        <UpcomingOpportunityDetails
          event={selected}
          account={account}
          onClose={() => {
            setSelected(undefined);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        />
      )}
    </>
  );
}
