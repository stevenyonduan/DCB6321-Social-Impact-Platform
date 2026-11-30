import { useState } from 'react';
import { defaultFeedFilters, type FeedFilters } from '../api/posts';
import {
  DiscoveryFilterDialog,
  DiscoveryInterestOptions,
} from './DiscoveryFilterDialog';
import type { DiscoveryCatalog } from './useDiscoveryInterests';

export function FeedFilterDialog({
  filters,
  catalog,
  onRetryCatalog,
  onClose,
  onApply,
}: {
  filters: FeedFilters;
  catalog: DiscoveryCatalog;
  onRetryCatalog: () => void;
  onClose: () => void;
  onApply: (filters: FeedFilters) => void;
}) {
  const [draft, setDraft] = useState(filters);

  return (
    <DiscoveryFilterDialog
      onClose={onClose}
      onClear={() => onApply(defaultFeedFilters)}
      onApply={() =>
        onApply({
          ...draft,
          interestIds: Array.isArray(catalog)
            ? draft.interestIds.filter((id) =>
                catalog.some((option) => option.id === id),
              )
            : draft.interestIds,
        })
      }
    >
      <label className="discovery-filter-select">
        Sort by
        <select
          value={draft.sort}
          onChange={(event) => {
            const sort =
              event.target.value === 'newest' ? 'newest' : 'recommended';
            setDraft({ ...draft, sort });
          }}
        >
          <option value="recommended">Recommended for you</option>
          <option value="newest">Newest first</option>
        </select>
      </label>
      <label className="discovery-filter-select">
        Posted by
        <select
          value={draft.authorType}
          onChange={(event) => {
            const { value } = event.target;
            setDraft({
              ...draft,
              authorType:
                value === 'member' || value === 'organization' ? value : '',
            });
          }}
        >
          <option value="">Everyone</option>
          <option value="member">People</option>
          <option value="organization">Organizations</option>
        </select>
      </label>
      <label className="discovery-filter-select">
        Follow status
        <select
          value={draft.following}
          onChange={(event) => {
            const { value } = event.target;
            setDraft({
              ...draft,
              following:
                value === 'following' || value === 'not-following' ? value : '',
            });
          }}
        >
          <option value="">Everyone</option>
          <option value="following">Following</option>
          <option value="not-following">Not following</option>
        </select>
      </label>
      <DiscoveryInterestOptions
        catalog={catalog}
        selected={draft.interestIds}
        onChange={(interestIds) =>
          setDraft((current) => ({ ...current, interestIds }))
        }
        onRetry={onRetryCatalog}
      />
      <label className="interest-option feed-recommended-only">
        <input
          type="checkbox"
          checked={draft.recommendedOnly}
          onChange={(event) =>
            setDraft({ ...draft, recommendedOnly: event.target.checked })
          }
        />
        Recommended only
      </label>
    </DiscoveryFilterDialog>
  );
}
