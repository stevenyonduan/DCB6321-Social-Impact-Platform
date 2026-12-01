import { useEffect, useState, type RefObject } from 'react';
import { ApiError } from '../api/auth';
import type { OrganizationProfile } from '../api/organizations';
import { searchDirectory } from '../api/search';

export function HourOrganizationPicker({
  accessToken,
  onUnauthorized,
  chosen,
  onChoose,
  inputRef,
  disabled,
}: {
  accessToken: string;
  onUnauthorized: () => void;
  chosen: OrganizationProfile | undefined;
  onChoose: (organization: OrganizationProfile | undefined) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  disabled: boolean;
}) {
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    query: string;
    page: number;
    attempt: number;
    items?: OrganizationProfile[];
    hasNext?: boolean;
  }>();
  const query = text.trim();
  const current =
    result?.query === query &&
    result.attempt === attempt &&
    result.page === page
      ? result
      : undefined;

  useEffect(() => {
    if (chosen || !query || disabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      void searchDirectory(
        'organizations',
        query,
        page,
        accessToken,
        signal,
      ).then(
        ({ items, hasNext }) => {
          if (!signal.aborted)
            setResult({
              query,
              page,
              attempt,
              items: items.flatMap((hit) =>
                hit.category === 'organizations' ? [hit.item] : [],
              ),
              hasNext,
            });
        },
        (failure: unknown) => {
          if (signal.aborted) return;
          if (failure instanceof ApiError && failure.status === 401)
            onUnauthorized();
          else setResult({ query, page, attempt });
        },
      );
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [accessToken, attempt, chosen, disabled, onUnauthorized, page, query]);

  return (
    <div className="hour-organization-field">
      <label>
        Organization
        <input
          ref={inputRef}
          type="search"
          value={chosen?.name ?? text}
          maxLength={200}
          placeholder="Search organizations"
          autoComplete="off"
          readOnly={disabled || Boolean(chosen)}
          onChange={(event) => {
            setText(event.target.value);
            setPage(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !chosen) event.preventDefault();
          }}
        />
      </label>
      {chosen ? (
        <button
          className="text-link"
          type="button"
          disabled={disabled}
          onClick={() => {
            setText('');
            setPage(0);
            onChoose(undefined);
            inputRef.current?.focus();
          }}
        >
          Change organization
        </button>
      ) : (
        query && (
          <div className="hour-organization-results">
            {!current ? (
              <p role="status">Finding organizations…</p>
            ) : !current.items ? (
              <>
                <p className="form-error" role="alert">
                  Couldn’t find organizations.
                </p>
                <button
                  className="text-link"
                  type="button"
                  onClick={() => setAttempt(attempt + 1)}
                >
                  Try again
                </button>
              </>
            ) : !current.items.length ? (
              <p role="status">No organizations found.</p>
            ) : (
              <>
                <ul aria-label="Matching organizations">
                  {current.items.map((organization) => (
                    <li key={organization.id}>
                      <button
                        type="button"
                        onClick={() => onChoose(organization)}
                      >
                        {organization.name}
                      </button>
                    </li>
                  ))}
                </ul>
                {(page > 0 || (current.hasNext && page < 10000)) && (
                  <div className="hours-page-actions">
                    <button
                      className="text-link"
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      Previous organizations
                    </button>
                    <button
                      className="text-link"
                      type="button"
                      disabled={!current.hasNext || page >= 10000}
                      onClick={() => setPage(page + 1)}
                    >
                      More organizations
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )
      )}
    </div>
  );
}
