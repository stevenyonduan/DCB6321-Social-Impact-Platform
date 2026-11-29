package edu.gatech.sip6321.opportunity;

import edu.gatech.sip6321.organization.OrganizationAuthorization;
import edu.gatech.sip6321.organization.OrganizationRepository;
import edu.gatech.sip6321.social.ValidatedImage;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

@Service
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class OpportunityService {
    private static final Logger LOG = LoggerFactory.getLogger(OpportunityService.class);
    private final OpportunityImageStorage images;
    private final OrganizationAuthorization authorization;
    private final OrganizationRepository organizations;
    private final EventRepository events;
    private final Clock clock;

    public OpportunityService(
            OrganizationAuthorization authorization,
            OrganizationRepository organizations,
            EventRepository events,
            Clock clock,
            OpportunityImageStorage images) {
        this.images = images;
        this.authorization = authorization;
        this.organizations = organizations;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    public OpportunityResponse publish(
            List<String> authorization, PublishOpportunityRequest request) {
        return publish(authorization, request, null);
    }

    @Transactional
    public OpportunityResponse publishWithImage(
            List<String> authorization, PublishOpportunityRequest request, MultipartFile image) {
        return publish(authorization, request, image);
    }

    private OpportunityResponse publish(
            List<String> authorization, PublishOpportunityRequest request, MultipartFile image) {
        var account = this.authorization.manager(authorization);
        requireOrganization(account.organizationId());
        if (request == null) throw OpportunityFailure.invalid();
        // Compare the stored-precision start to the full-precision server clock.
        if (!request.eventStart().isAfter(clock.instant()))
            throw OpportunityFailure.startNotFuture();
        if (image != null && request.imageUrl() != null) throw OpportunityFailure.invalid();
        String imageUrl = image == null ? request.imageUrl() : upload(image);
        return events.saveAndFlush(
                        Event.create(account.organizationId(), account.id(), request, imageUrl))
                .response();
    }

    public OpportunityImageStorage.Photo image(List<String> headers, UUID eventId) {
        authorization.account(headers);
        var reference =
                events.findById(eventId)
                        .map(event -> event.response().imageUrl())
                        .orElseThrow(OpportunityFailure::imageMissing);
        return images.download(reference);
    }

    private String upload(MultipartFile file) {
        var image = ValidatedImage.read(file);
        if (!TransactionSynchronizationManager.isSynchronizationActive())
            throw new IllegalStateException("Opportunity photo uploads require a transaction");
        String reference = images.upload(image);
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        if (status == STATUS_ROLLED_BACK) {
                            try {
                                images.delete(reference);
                            } catch (RuntimeException ignored) {
                                LOG.warn(
                                        "Opportunity photo cleanup failed; orphan reconciliation required");
                            }
                        } else if (status == STATUS_UNKNOWN) {
                            LOG.warn(
                                    "Opportunity photo transaction outcome unknown; reconciliation required");
                        }
                    }
                });
        return reference;
    }

    @Transactional(readOnly = true)
    public OpportunityPage list(
            List<String> authorization, UUID organizationId, int page, int size) {
        this.authorization.account(authorization);
        if (organizationId == null || page < 0 || page > 10000 || size < 1 || size > 100)
            throw OpportunityFailure.invalid();
        requireOrganization(organizationId);
        // One cutoff for the entire SQL Slice; flooring avoids JDBC rounding to the next
        // microsecond.
        var cutoff = clock.instant().truncatedTo(ChronoUnit.MICROS);
        var result =
                events.findByOrganizationIdAndEventStartAfterOrderByEventStartAscIdAsc(
                        organizationId, cutoff, PageRequest.of(page, size));
        return new OpportunityPage(
                result.getContent().stream().map(Event::response).toList(),
                page,
                size,
                result.hasNext());
    }

    private void requireOrganization(UUID id) {
        if (!organizations.existsById(id)) throw OpportunityFailure.missing();
    }
}
