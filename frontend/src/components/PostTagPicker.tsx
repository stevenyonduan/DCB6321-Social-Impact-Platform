import { useId, useState } from 'react';
import type { CommunityAccount } from './CommunityPost';
import { DiscoveryInterestOptions } from './DiscoveryFilterDialog';
import { useDiscoveryInterests } from './useDiscoveryInterests';

export function PostTagPicker({
  account,
  interests,
  selected,
  onChange,
  disabled,
}: {
  account: CommunityAccount;
  interests?: ReturnType<typeof useDiscoveryInterests>;
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const ownCatalog = useDiscoveryInterests(
    account.accessToken,
    account.onUnauthorized,
    open && !interests,
  );
  const { catalog, retry } = interests ?? ownCatalog;
  const count = selected.length;

  return (
    <div className="post-tag-picker">
      <button
        className="text-link"
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {count ? `Interest tags (${count} selected)` : 'Add interest tags'}
      </button>
      {open && (
        <div id={panelId}>
          <DiscoveryInterestOptions
            catalog={catalog ?? 'retrying'}
            selected={selected}
            onChange={onChange}
            onRetry={retry}
            disabled={disabled}
          />
        </div>
      )}
    </div>
  );
}
