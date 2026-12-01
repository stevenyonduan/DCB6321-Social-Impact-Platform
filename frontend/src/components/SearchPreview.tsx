import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { ApiError } from '../api/auth';
import { memberName } from '../api/members';
import {
  searchCategories,
  searchCategoryLabels,
  searchDirectory,
  type SearchCategory,
  type SearchHit,
} from '../api/search';
import type { CommunityAccount } from './CommunityPost';
import { MemberAvatar } from './MemberAvatar';

const previewDelay = 250;
const previewSize = 2;

type PreviewResults = Partial<Record<SearchCategory, SearchHit[] | 'error'>>;

export function SearchPreview({
  id,
  query,
  account,
  onSelect,
  onSeeAll,
}: {
  id: string;
  query: string;
  account: CommunityAccount;
  onSelect: (hit: SearchHit) => void;
  onSeeAll: () => void;
}) {
  const { accessToken, onUnauthorized } = account;
  const [results, setResults] = useState<PreviewResults>({});

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      for (const category of searchCategories) {
        void searchDirectory(
          category,
          query,
          0,
          accessToken,
          signal,
          previewSize,
        ).then(
          ({ items }) => {
            if (!signal.aborted)
              setResults((current) => ({ ...current, [category]: items }));
          },
          (error: unknown) => {
            if (signal.aborted) return;
            if (error instanceof ApiError && error.status === 401) {
              controller.abort();
              onUnauthorized();
              return;
            }
            setResults((current) => ({ ...current, [category]: 'error' }));
          },
        );
      }
    }, previewDelay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [accessToken, onUnauthorized, query]);

  const loading = searchCategories.some(
    (category) => results[category] === undefined,
  );
  const hasMatches = searchCategories.some((category) => {
    const items = results[category];
    return Array.isArray(items) && items.length > 0;
  });
  const hasError = searchCategories.some(
    (category) => results[category] === 'error',
  );

  return (
    <section
      id={id}
      className="search-preview"
      aria-label="Search preview"
      onMouseDown={(event) => {
        // Keep the search field focused until a pointer-selected option runs.
        if (
          event.target instanceof Element &&
          event.target.closest('[data-preview-option]')
        )
          event.preventDefault();
      }}
    >
      <div className="search-preview-matches">
        {searchCategories.map((category) => {
          const matches = results[category];
          if (!Array.isArray(matches) || !matches.length) return null;
          const label = searchCategoryLabels[category];
          return (
            <div className="search-preview-group" key={category}>
              <h2>{label}</h2>
              <ul aria-label={label}>
                {matches.map((hit) => (
                  <li key={hit.item.id}>
                    <button
                      type="button"
                      data-preview-option
                      onClick={() => onSelect(hit)}
                    >
                      {hit.category === 'people' ? (
                        <>
                          <MemberAvatar
                            as="span"
                            member={hit.item}
                            accessToken={accessToken}
                            className="person-avatar community-avatar"
                          />
                          <span>
                            {memberName(hit.item) || 'Community member'}
                          </span>
                        </>
                      ) : hit.category === 'organizations' ? (
                        hit.item.name
                      ) : (
                        hit.item.title
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {loading && <p role="status">Searching…</p>}
        {!loading && !hasMatches && (
          <p role="status">
            {hasError ? 'Couldn’t load the preview.' : 'No preview matches.'}
          </p>
        )}
      </div>
      <button
        className="search-preview-all"
        type="button"
        data-preview-option
        onClick={onSeeAll}
      >
        See all results <ChevronRight aria-hidden="true" />
      </button>
    </section>
  );
}
