import { useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { FormDialog } from './FormDialog';
import type { DiscoveryCatalog } from './useDiscoveryInterests';

export function DiscoveryFilterDialog({
  onClose,
  onApply,
  onClear,
  children,
}: {
  onClose: () => void;
  onApply: () => void;
  onClear: () => void;
  children: ReactNode;
}) {
  const close = useRef<HTMLButtonElement>(null);
  return (
    <FormDialog
      title="Filter & sort"
      className="discovery-filter-dialog"
      initialFocus={close}
      busy={false}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        onApply();
      }}
    >
      <button
        ref={close}
        className="dialog-close discovery-filter-close"
        type="button"
        aria-label="Close filter and sort"
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </button>
      {children}
      <div className="organization-form-actions">
        <button
          className="button dialog-cancel"
          type="button"
          onClick={onClear}
        >
          Clear all
        </button>
        <button className="button primary" type="submit">
          Apply
        </button>
      </div>
    </FormDialog>
  );
}

export function DiscoveryInterestOptions({
  catalog,
  selected,
  onChange,
  onRetry,
  disabled = false,
}: {
  catalog: DiscoveryCatalog;
  selected: string[];
  onChange: (ids: string[]) => void;
  onRetry: () => void;
  disabled?: boolean;
}) {
  const [limited] = useState(!Array.isArray(catalog));
  return (
    <fieldset className="interest-picker" disabled={disabled}>
      <legend>Interests</legend>
      <div className={limited ? 'discovery-interest-retry' : undefined}>
        {catalog === 'error' ? (
          <>
            <p className="form-error" role="alert">
              Couldn’t load interests.
            </p>
            <button
              className="button dialog-cancel"
              type="button"
              onClick={onRetry}
            >
              Try again
            </button>
          </>
        ) : catalog === 'retrying' ? (
          <p className="profile-empty" role="status">
            Loading interests…
          </p>
        ) : !catalog.length ? (
          <p className="profile-empty">No interests are available.</p>
        ) : (
          <div className="interest-options">
            {catalog.map(({ id, name }) => (
              <label key={id} className="interest-option">
                <input
                  type="checkbox"
                  checked={selected.includes(id)}
                  onChange={(event) =>
                    onChange(
                      event.target.checked
                        ? [...selected, id]
                        : selected.filter((item) => item !== id),
                    )
                  }
                />
                {name}
              </label>
            ))}
          </div>
        )}
      </div>
    </fieldset>
  );
}
