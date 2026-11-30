import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Clock, MapPin, SlidersHorizontal } from 'lucide-react';
import { ApiError } from '../api/auth';
import { loadInterestCatalog, type Interest } from '../api/interests';
import { canEditOrganization } from '../api/organizations';
import {
  emptyOpportunityFilters,
  listGlobalOpportunities,
  opportunityWebUrl,
  type GlobalOpportunity,
  type OpportunityFilters,
  type OpportunitySort,
} from '../api/opportunities';
import type { CommunityAccount } from './CommunityPost';
import { EventDetailsDialog } from './EventDetailsDialog';
import { InternalRegistration } from './InternalRegistration';
import { OpportunityImage } from './OpportunityImage';
import { OpportunityFilterDialog } from './OpportunityFilterDialog';
import { isOrganizationPage } from '../navigation';
import { PageLink } from './PageLink';

const dateAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function HomeOpportunities({ account }: { account: CommunityAccount }) {
  const { accessToken, onUnauthorized } = account;
  const [query, setQuery] = useState({
    page: 0,
    filters: emptyOpportunityFilters,
    sort: 'soonest' as OpportunitySort,
  });
  const [filterOpen, setFilterOpen] = useState(false);
  const [catalog, setCatalog] = useState<Interest[] | 'error' | 'retrying'>();
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const filterButton = useRef<HTMLButtonElement>(null);
  const { filters } = query;
  const filtered = Boolean(
    filters.startDate || filters.endDate || filters.interestIds.length,
  );
  const hasCustomView = filtered || query.sort === 'recommended';
  const filterLoading = filterOpen && catalog === undefined;
  const [result, setResult] = useState<{
    query: typeof query;
    data?: Awaited<ReturnType<typeof listGlobalOpportunities>>;
    invalidInterest?: boolean;
  }>();
  const [selected, setSelected] = useState<GlobalOpportunity>();
  const trigger = useRef<HTMLButtonElement>(null);
  const current = result?.query === query ? result : undefined;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    void listGlobalOpportunities(
      query.page,
      query.filters,
      query.sort,
      accessToken,
      controller.signal,
    ).then(
      (opportunities) => {
        if (!controller.signal.aborted)
          setResult({ query, data: opportunities });
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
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
  }, [accessToken, onUnauthorized, query]);

  useEffect(() => {
    const controller = new AbortController();
    void loadInterestCatalog(accessToken, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setCatalog(items);
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401)
          onUnauthorized();
        else setCatalog('error');
      },
    );
    return () => controller.abort();
  }, [accessToken, catalogAttempt, onUnauthorized]);

  const registration = selected && opportunityWebUrl(selected.registrationUrl);

  function closeFilters() {
    setFilterOpen(false);
    requestAnimationFrame(() => filterButton.current?.focus());
  }

  function applyFilters(next: OpportunityFilters, sort: OpportunitySort) {
    setQuery({ page: 0, filters: next, sort });
    closeFilters();
  }

  return (
    <section className="event-column" aria-labelledby="opportunities-title">
      <div className="column-heading">
        <h2 id="opportunities-title">Upcoming opportunities</h2>
        <button
          className="button dialog-cancel opportunity-filter-trigger"
          type="button"
          ref={filterButton}
          aria-haspopup="dialog"
          aria-label={
            !filterLoading && hasCustomView
              ? 'Filter & sort (active)'
              : undefined
          }
          data-active={hasCustomView}
          onClick={() => setFilterOpen(true)}
        >
          <SlidersHorizontal aria-hidden="true" />{' '}
          {filterLoading ? 'Loading filters…' : 'Filter & sort'}
        </button>
      </div>
      {!current && <p role="status">Loading opportunities…</p>}
      {current && !data && (
        <div className="profile-card post-load-error">
          <p role="alert">
            {current.invalidInterest
              ? 'An interest is no longer available. Update or clear your filters.'
              : 'Couldn’t load opportunities.'}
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
            {current.invalidInterest ? 'Update filters' : 'Try again'}
          </button>
        </div>
      )}
      {data &&
        (data.items.length ? (
          <div className="opportunity-list">
            {data.items.map((event) => {
              const organizer = `organizations/${event.organizationId}`;
              return (
                <article className="opportunity-card" key={event.id}>
                  <OpportunityImage
                    eventId={event.id}
                    imageUrl={event.imageUrl}
                    accessToken={accessToken}
                    className="home-opportunity-image"
                  />
                  <div className="opportunity-body">
                    <h3>{event.title}</h3>
                    <p className="event-organizer">
                      {isOrganizationPage(organizer) ? (
                        <PageLink
                          className="profile-name-link"
                          page={organizer}
                        >
                          {event.organizationName}
                        </PageLink>
                      ) : (
                        event.organizationName
                      )}
                    </p>
                    <p className="event-meta">
                      <MapPin aria-hidden="true" />
                      {event.location}
                    </p>
                    <p className="event-meta">
                      <Clock aria-hidden="true" />
                      <time dateTime={event.eventStart}>
                        {dateAndTime.format(new Date(event.eventStart))}
                      </time>
                    </p>
                    <button
                      type="button"
                      aria-label={`Take a look at ${event.title}`}
                      onClick={(click) => {
                        trigger.current = click.currentTarget;
                        setSelected(event);
                      }}
                    >
                      Take a look <ArrowUpRight aria-hidden="true" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="profile-empty">
            {data.page === 0
              ? filtered
                ? 'No upcoming opportunities match your filters.'
                : 'No upcoming opportunities yet.'
              : 'No opportunities on this page.'}
          </p>
        ))}
      {data && (data.page > 0 || (data.hasNext && data.page < 10_000)) && (
        <nav className="home-opportunity-pages" aria-label="Opportunity pages">
          <button
            className="button dialog-cancel"
            type="button"
            disabled={data.page === 0}
            onClick={() => setQuery({ ...query, page: data.page - 1 })}
          >
            Previous
          </button>
          <button
            className="button dialog-cancel"
            type="button"
            disabled={!data.hasNext || data.page === 10_000}
            onClick={() => setQuery({ ...query, page: data.page + 1 })}
          >
            Next
          </button>
        </nav>
      )}
      {filterOpen && catalog !== undefined && (
        <OpportunityFilterDialog
          filters={filters}
          sort={query.sort}
          catalog={catalog}
          onRetryCatalog={() => {
            setCatalog('retrying');
            setCatalogAttempt((value) => value + 1);
          }}
          onClose={closeFilters}
          onApply={applyFilters}
        />
      )}
      {selected && (
        <EventDetailsDialog
          event={selected}
          image={{
            eventId: selected.id,
            imageUrl: selected.imageUrl,
            accessToken,
          }}
          description={selected.description}
          attendees={
            selected.registrationType === 'INTERNAL' &&
            canEditOrganization(account.profile, selected.organizationId)
              ? { eventId: selected.id, accessToken, onUnauthorized }
              : undefined
          }
          onClose={() => {
            setSelected(undefined);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        >
          {selected.registrationType === 'INTERNAL' ? (
            <InternalRegistration
              eventId={selected.id}
              eventStart={selected.eventStart}
              accessToken={accessToken}
              onUnauthorized={onUnauthorized}
            />
          ) : (
            <div className="registered-event-actions">
              {registration ? (
                <a
                  className="organization-website"
                  href={registration.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Register on {registration.hostname}
                </a>
              ) : (
                <p className="profile-empty">Registration link unavailable.</p>
              )}
            </div>
          )}
        </EventDetailsDialog>
      )}
    </section>
  );
}
