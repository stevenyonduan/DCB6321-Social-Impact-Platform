import { canEditOrganization } from '../api/organizations';
import {
  opportunityWebUrl,
  type GlobalOpportunity,
} from '../api/opportunities';
import type { CommunityAccount } from './CommunityPost';
import { EventDetailsDialog } from './EventDetailsDialog';
import { InternalRegistration } from './InternalRegistration';

export function UpcomingOpportunityDetails({
  event,
  account,
  onClose,
}: {
  event: GlobalOpportunity;
  account: CommunityAccount;
  onClose: () => void;
}) {
  const { accessToken, onUnauthorized, profile } = account;
  const registration = opportunityWebUrl(event.registrationUrl);
  return (
    <EventDetailsDialog
      event={event}
      image={{ eventId: event.id, imageUrl: event.imageUrl, accessToken }}
      description={event.description}
      attendees={
        event.registrationType === 'INTERNAL' &&
        canEditOrganization(profile, event.organizationId)
          ? { eventId: event.id, accessToken, onUnauthorized }
          : undefined
      }
      onClose={onClose}
    >
      {event.registrationType === 'INTERNAL' ? (
        <InternalRegistration
          eventId={event.id}
          eventStart={event.eventStart}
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
  );
}
