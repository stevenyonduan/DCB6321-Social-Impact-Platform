import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { ApiError } from '../api/auth';
import {
  defaultFeedFilters,
  loadPersonalizedFeed,
  loadSavedPosts,
  type FeedFilters,
  type Post,
} from '../api/posts';
import { FeedFilterDialog } from './FeedFilterDialog';
import type { useDiscoveryInterests } from './useDiscoveryInterests';
import type { FollowTarget } from '../api/follows';
import { CommunityPost, type CommunityAccount } from './CommunityPost';
import { PostComposer } from './PostComposer';

export function CommunityPosts({
  account,
  saved = false,
  interests,
}: {
  account: CommunityAccount;
  saved?: boolean;
  interests?: ReturnType<typeof useDiscoveryInterests>;
}) {
  const [posts, setPosts] = useState<Post[]>([]);
  const removedIds = useRef(new Set<string>());
  const removalFeedback = useRef<HTMLParagraphElement>(null);
  const [removal, setRemoval] = useState('');
  const [query, setQuery] = useState({ page: 0, filters: defaultFeedFilters });
  const [filterOpen, setFilterOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const [followChanges, setFollowChanges] = useState(
    new Map<string, boolean>(),
  );
  const { filters } = query;
  const filtered = Boolean(
    filters.authorType ||
    filters.following ||
    filters.interestIds.length ||
    filters.recommendedOnly,
  );
  const customView = filtered || filters.sort !== defaultFeedFilters.sort;
  const filtersLoading = filterOpen && interests?.catalog === undefined;
  const [result, setResult] = useState<{
    query: typeof query;
    hasNext?: boolean;
    invalidInterest?: boolean;
  }>();
  const [posted, setPosted] = useState(false);
  const { accessToken, onUnauthorized } = account;
  const current = result?.query === query ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const request = saved
      ? loadSavedPosts(accessToken, signal).then((items) => ({
          items,
          hasNext: false,
        }))
      : loadPersonalizedFeed(query.page, query.filters, accessToken, signal);
    void request.then(
      ({ items, hasNext }) => {
        if (signal.aborted) return;
        setPosts((existing) => {
          const seen = new Set(existing.map((post) => post.id));
          return [
            ...existing,
            ...items.filter(
              (post) => !seen.has(post.id) && !removedIds.current.has(post.id),
            ),
          ];
        });
        setResult({ query, hasNext });
      },
      (failure: unknown) => {
        if (signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else
          setResult({
            query,
            invalidInterest:
              failure instanceof ApiError &&
              failure.code === 'UNKNOWN_INTEREST',
          });
      },
    );
    return () => controller.abort();
  }, [accessToken, onUnauthorized, query, saved]);

  function closeFilters() {
    setFilterOpen(false);
    requestAnimationFrame(() => filterButton.current?.focus());
  }

  function applyFilters(next: FeedFilters) {
    setPosts([]);
    setFollowChanges(new Map());
    setQuery({ page: 0, filters: next });
    closeFilters();
  }

  function changeFollow({ id, kind }: FollowTarget, following: boolean) {
    setFollowChanges((changes) =>
      new Map(changes).set(`${kind}/${id}`, following),
    );
  }

  return (
    <>
      {!saved && interests && (
        <div className="column-heading">
          <h2 id="feed-title">Your community</h2>
          <button
            className="button dialog-cancel discovery-filter-trigger"
            type="button"
            ref={filterButton}
            aria-haspopup="dialog"
            aria-label={
              filtersLoading
                ? 'Loading post filters…'
                : customView
                  ? 'Filter & sort posts (active)'
                  : 'Filter & sort posts'
            }
            data-active={customView}
            onClick={() => setFilterOpen(true)}
          >
            <SlidersHorizontal aria-hidden="true" />{' '}
            {filtersLoading ? 'Loading filters…' : 'Filter & sort'}
          </button>
        </div>
      )}
      {filterOpen && interests?.catalog !== undefined && (
        <FeedFilterDialog
          filters={filters}
          catalog={interests.catalog}
          onRetryCatalog={interests.retry}
          onClose={closeFilters}
          onApply={applyFilters}
        />
      )}
      {!saved && (
        <PostComposer
          account={account}
          interests={interests}
          onPosted={() => {
            setPosted(true);
            setPosts([]);
            setQuery((current) => ({ ...current, page: 0 }));
          }}
        />
      )}
      {posted && (
        <p className="post-media-note" role="status">
          Post published.
        </p>
      )}
      {removal && (
        <p
          className="post-media-note"
          role="status"
          tabIndex={-1}
          ref={removalFeedback}
        >
          {removal}
        </p>
      )}
      {posts.map((post) => (
        <CommunityPost
          key={post.id}
          account={account}
          post={post}
          feedFollow={
            saved
              ? undefined
              : { changes: followChanges, onChange: changeFollow }
          }
          onRemove={(deleted) => {
            removedIds.current.add(post.id);
            setPosts((existing) =>
              existing.filter((item) => item.id !== post.id),
            );
            if (!saved && query.page > 0)
              setQuery({ ...query, page: query.page - 1 });
            setRemoval(
              deleted ? 'Post deleted.' : 'This post is no longer available.',
            );
            requestAnimationFrame(() => removalFeedback.current?.focus());
          }}
          onUpdate={(changes) => {
            if (
              !saved &&
              changes.interestTags &&
              (changes.interestTags.length !==
                (post.interestTags?.length ?? 0) ||
                changes.interestTags.some(
                  ({ id }) => !post.interestTags?.some((tag) => tag.id === id),
                ))
            ) {
              setPosts([]);
              setQuery((current) => ({ ...current, page: 0 }));
              return;
            }
            setPosts((existing) =>
              existing.map((item) =>
                item.id === post.id ? { ...item, ...changes } : item,
              ),
            );
          }}
        />
      ))}
      {!current && (
        <p className="post-media-note" role="status">
          Loading posts…
        </p>
      )}
      {current && current.hasNext === undefined && (
        <div className="profile-card post-load-error">
          <p role="alert">
            {saved
              ? 'Couldn’t load your saved posts.'
              : current.invalidInterest
                ? 'An interest is no longer available. Update or clear your filters.'
                : 'Couldn’t load the community feed.'}
          </p>
          <button
            className="button dialog-cancel"
            type="button"
            onClick={() =>
              current.invalidInterest
                ? setFilterOpen(true)
                : setQuery({ ...query })
            }
          >
            {current.invalidInterest ? 'Update post filters' : 'Try again'}
          </button>
        </div>
      )}
      {current?.hasNext === false && posts.length === 0 && (
        <p className="profile-empty">
          {saved
            ? 'No saved posts yet.'
            : filtered
              ? 'No posts match your filters.'
              : 'No posts yet. Be the first to share something.'}
        </p>
      )}
      {current?.hasNext && query.page < 10_000 && (
        <button
          className="button dialog-cancel"
          type="button"
          onClick={() => setQuery({ ...query, page: query.page + 1 })}
        >
          Load more posts
        </button>
      )}
    </>
  );
}
