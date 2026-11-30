import { useId, useRef, useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import type { Interest } from '../api/interests';
import {
  emptyOpportunityFilters,
  type OpportunityFilters,
  type OpportunitySort,
} from '../api/opportunities';
import { FormDialog } from './FormDialog';

const dayMilliseconds = 86_400_000;
const dateWindowDays = 90;
const noEnd = dateWindowDays + 1;
const displayDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeZone: 'UTC',
});

function daysFrom(today: number, date: string) {
  return Math.max(
    0,
    Math.min(dateWindowDays, (Date.parse(date) - today) / dayMilliseconds),
  );
}

function isoDate(today: number, day: number) {
  return new Date(today + day * dayMilliseconds).toISOString().slice(0, 10);
}

export function OpportunityFilterDialog({
  filters,
  sort,
  catalog,
  onRetryCatalog,
  onClose,
  onApply,
}: {
  filters: OpportunityFilters;
  sort: OpportunitySort;
  catalog: Interest[] | 'error' | 'retrying';
  onRetryCatalog: () => void;
  onClose: () => void;
  onApply: (filters: OpportunityFilters, sort: OpportunitySort) => void;
}) {
  const [selectedSort, setSelectedSort] = useState(sort);
  const [selectedInterests, setSelectedInterests] = useState(
    filters.interestIds,
  );
  const [limitedInterests] = useState(!Array.isArray(catalog));
  const [today] = useState(() =>
    Date.parse(new Date().toISOString().slice(0, 10)),
  );
  const [anyDate, setAnyDate] = useState(
    !filters.startDate && !filters.endDate,
  );
  const [start, setStart] = useState(
    filters.startDate ? daysFrom(today, filters.startDate) : 0,
  );
  const [end, setEnd] = useState(
    filters.endDate
      ? daysFrom(today, filters.endDate)
      : filters.startDate
        ? noEnd
        : 30,
  );
  const closeButton = useRef<HTMLButtonElement>(null);
  const dateNote = useId();
  const from = displayDate.format(today + start * dayMilliseconds);
  const to =
    end === noEnd
      ? 'No end date'
      : displayDate.format(today + end * dayMilliseconds);

  return (
    <FormDialog
      title="Filter & sort"
      className="opportunity-filter-dialog"
      initialFocus={closeButton}
      busy={false}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const interestIds = Array.isArray(catalog)
          ? selectedInterests.filter((id) =>
              catalog.some((item) => item.id === id),
            )
          : selectedInterests;
        onApply(
          {
            interestIds,
            startDate: anyDate ? '' : isoDate(today, start),
            endDate: anyDate || end === noEnd ? '' : isoDate(today, end),
          },
          selectedSort,
        );
      }}
    >
      <button
        ref={closeButton}
        className="dialog-close opportunity-filter-close"
        type="button"
        aria-label="Close filter and sort"
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </button>
      <label className="opportunity-sort">
        Sort by
        <select
          value={selectedSort}
          onChange={(event) => {
            setSelectedSort(
              event.target.value === 'recommended' ? 'recommended' : 'soonest',
            );
          }}
        >
          <option value="soonest">Soonest</option>
          <option value="recommended">Recommended for you</option>
        </select>
      </label>
      <fieldset className="interest-picker">
        <legend>Interests</legend>
        <div
          className={
            limitedInterests ? 'opportunity-filter-interest-retry' : undefined
          }
        >
          {catalog === 'error' ? (
            <>
              <p className="form-error" role="alert">
                Couldn’t load interests.
              </p>
              <button
                className="button dialog-cancel"
                type="button"
                onClick={onRetryCatalog}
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
                    checked={selectedInterests.includes(id)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelectedInterests((current) =>
                        checked
                          ? [...current, id]
                          : current.filter((selected) => selected !== id),
                      );
                    }}
                  />
                  {name}
                </label>
              ))}
            </div>
          )}
        </div>
      </fieldset>
      <fieldset>
        <legend>Date range</legend>
        <label className="interest-option">
          <input
            type="checkbox"
            checked={anyDate}
            onChange={(event) => setAnyDate(event.target.checked)}
          />
          Any date
        </label>
        {!anyDate && (
          <>
            <div className="opportunity-filter-date-values" aria-hidden="true">
              <span>
                From <strong>{from}</strong>
              </span>
              <span>
                To <strong>{to}</strong>
              </span>
            </div>
            <div
              className="opportunity-date-slider"
              data-close={end - start < 8}
              style={
                {
                  '--range-start': `${(start / noEnd) * 100}%`,
                  '--range-end': `${(end / noEnd) * 100}%`,
                } as CSSProperties
              }
            >
              <div
                className="opportunity-date-slider-track"
                aria-hidden="true"
              />
              <input
                aria-label="From date"
                aria-valuetext={from}
                aria-describedby={dateNote}
                className="opportunity-date-from"
                type="range"
                min={0}
                max={noEnd}
                value={start}
                onChange={(event) =>
                  setStart(
                    Math.min(
                      event.currentTarget.valueAsNumber,
                      end,
                      dateWindowDays,
                    ),
                  )
                }
              />
              <input
                aria-label="To date"
                aria-valuetext={to}
                aria-describedby={dateNote}
                className="opportunity-date-to"
                type="range"
                min={0}
                max={noEnd}
                value={end}
                onChange={(event) =>
                  setEnd(Math.max(event.currentTarget.valueAsNumber, start))
                }
              />
            </div>
          </>
        )}
        <p className="opportunity-filter-date-note" id={dateNote}>
          Dates use the event’s start date in UTC.
        </p>
      </fieldset>
      <div className="organization-form-actions">
        <button
          className="button dialog-cancel"
          type="button"
          onClick={() => onApply(emptyOpportunityFilters, 'soonest')}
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
