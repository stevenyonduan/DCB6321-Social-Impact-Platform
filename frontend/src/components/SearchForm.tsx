import {
  lazy,
  Suspense,
  useId,
  useRef,
  useState,
  useContext,
  type RefObject,
} from 'react';
import { Search } from 'lucide-react';
import type { GlobalOpportunity } from '../api/opportunities';
import type { SearchHit } from '../api/search';
import { NavigationContext, isOrganizationPage } from '../navigation';
import type { CommunityAccount } from './CommunityPost';
import { SearchPreview } from './SearchPreview';

const UpcomingOpportunityDetails = lazy(() =>
  import('./UpcomingOpportunityDetails').then(
    ({ UpcomingOpportunityDetails }) => ({
      default: UpcomingOpportunityDetails,
    }),
  ),
);

export function SearchForm({
  initialQuery = '',
  inputRef,
  onSearch,
  account,
}: {
  initialQuery?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  onSearch: (query: string) => void;
  account: CommunityAccount;
}) {
  const navigate = useContext(NavigationContext);
  const localInput = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localInput;
  const [text, setText] = useState(initialQuery);
  const [error, setError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [opportunity, setOpportunity] = useState<GlobalOpportunity>();
  const errorId = useId();
  const previewId = useId();
  const query = text.replace(/\p{White_Space}+/gu, ' ').trim();
  const queryLength = Array.from(query.toLowerCase()).length;
  const showPreview =
    previewOpen && !opportunity && queryLength >= 2 && queryLength <= 200;

  function submit() {
    setPreviewOpen(false);
    if (!query) setError('Enter a search term.');
    else if (queryLength > 200) setError('Enter 200 characters or fewer.');
    else onSearch(query);
  }

  function select(hit: SearchHit) {
    setPreviewOpen(false);
    if (hit.category === 'opportunities') {
      setOpportunity(hit.item);
    } else if (hit.category === 'people') {
      const id = hit.item.id.toLowerCase();
      navigate(id === account.profile.id ? 'profile' : `members/${id}`);
    } else {
      const page = `organizations/${hit.item.id.toLowerCase()}`;
      if (isOrganizationPage(page)) navigate(page);
    }
  }

  return (
    <>
      <form
        className="directory-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setPreviewOpen(false);
        }}
        onKeyDown={(event) => {
          if (!showPreview || event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            input.current?.focus();
            setPreviewOpen(false);
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const options = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[data-preview-option]',
              ),
            );
            const index = options.findIndex(
              (option) => option === event.target,
            );
            const target =
              event.key === 'ArrowDown'
                ? (options[index + 1] ?? input.current)
                : index === -1
                  ? options.at(-1)
                  : (options[index - 1] ?? input.current);
            if (target) {
              event.preventDefault();
              target.focus();
            }
          }
        }}
      >
        <div className="directory-search-field">
          <input
            ref={input}
            type="search"
            name="search"
            aria-label="Search directory"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            aria-controls={showPreview ? previewId : undefined}
            autoComplete="off"
            placeholder="Search"
            maxLength={4096}
            value={text}
            onFocus={() => setPreviewOpen(true)}
            onChange={(event) => {
              setText(event.target.value);
              setError('');
              setPreviewOpen(true);
            }}
          />
          <button type="submit" aria-label="Search">
            <Search aria-hidden="true" size={18} />
          </button>
        </div>
        {showPreview && (
          <SearchPreview
            key={query}
            id={previewId}
            query={query}
            account={account}
            onSelect={select}
            onSeeAll={submit}
          />
        )}
        {error && (
          <p id={errorId} role="alert" className="form-error">
            {error}
          </p>
        )}
      </form>
      {opportunity && (
        <Suspense fallback={<p role="status">Loading event details…</p>}>
          <UpcomingOpportunityDetails
            event={opportunity}
            account={account}
            onClose={() => {
              setOpportunity(undefined);
              requestAnimationFrame(() => {
                input.current?.focus();
                setPreviewOpen(false);
              });
            }}
          />
        </Suspense>
      )}
    </>
  );
}
