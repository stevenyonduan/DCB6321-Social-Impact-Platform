package edu.gatech.sip6321.hours;

import edu.gatech.sip6321.organization.OrganizationAuthorization;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class HourClaimService {
    private final OrganizationAuthorization authorization;
    private final HourClaimRepository rows;
    private final Clock clock;

    public HourClaimService(
            OrganizationAuthorization authorization, HourClaimRepository rows, Clock clock) {
        this.authorization = authorization;
        this.rows = rows;
        this.clock = clock;
    }

    @Transactional
    public HourClaimResponse submit(List<String> headers, SubmitHourClaimRequest request) {
        var account = authorization.account(headers);
        if (request == null) throw HourClaimFailure.invalid();
        Instant now = clock.instant();
        if (request.workDate().isAfter(now.atOffset(ZoneOffset.UTC).toLocalDate()))
            throw HourClaimFailure.date();
        rows.requireOrganization(request.organizationId());
        if (request.eventId() != null) {
            var event = rows.lockEvent(request.eventId());
            // Date intersects [start,end); midnight at end belongs to the preceding day only.
            Instant day = request.workDate().atStartOfDay().toInstant(ZoneOffset.UTC);
            if (!event.organizationId().equals(request.organizationId())
                    || event.end().isAfter(now)
                    || !event.end().isAfter(event.start())
                    || !day.isBefore(event.end())
                    || !day.plus(1, ChronoUnit.DAYS).isAfter(event.start()))
                throw HourClaimFailure.event();
        }
        return rows.insert(account.id(), request, now.truncatedTo(ChronoUnit.MICROS));
    }

    @Transactional(readOnly = true)
    public HourClaimPage<HourClaimResponse> mine(
            List<String> headers, HourClaimStatus status, int page, int size) {
        var account = authorization.account(headers);
        pagination(page, size);
        var result = rows.list(account.id(), false, status, page, size);
        return new HourClaimPage<>(
                result.stream().limit(size).map(HourClaimRepository.Row::claim).toList(),
                page,
                size,
                result.size() > size);
    }

    @Transactional
    public HourClaimPage<HourReviewResponse> queue(
            List<String> headers, HourClaimStatus status, int page, int size) {
        var account = authorization.manager(headers);
        pagination(page, size);
        rows.lockManager(account.id(), account.organizationId());
        var result =
                rows.list(
                        account.organizationId(),
                        true,
                        status == null ? HourClaimStatus.PENDING : status,
                        page,
                        size);
        return new HourClaimPage<>(
                result.stream().limit(size).map(r -> r.review(account.id())).toList(),
                page,
                size,
                result.size() > size);
    }

    @Transactional
    public HourReviewResponse decide(
            List<String> headers, UUID id, ReviewHourClaimRequest request) {
        var account = authorization.manager(headers);
        if (id == null || request == null) throw HourClaimFailure.invalid();
        // Lock order: reviewer account, then organization-scoped claim. Role removal locks account.
        rows.lockManager(account.id(), account.organizationId());
        var claim = rows.lockClaim(id, account.organizationId()).claim();
        if (claim.volunteerId().equals(account.id())) throw HourClaimFailure.self();
        if (claim.status() != HourClaimStatus.PENDING) throw HourClaimFailure.conflict();
        Instant time = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (time.isBefore(claim.submittedAt())) throw HourClaimFailure.unavailable();
        return rows.decide(id, account.organizationId(), account.id(), request.status(), time)
                .review(account.id());
    }

    @Transactional(readOnly = true)
    public VerifiedHoursSummary volunteerHours(List<String> headers, UUID memberId) {
        authorization.account(headers);
        return rows.volunteerHours(memberId);
    }

    @Transactional(readOnly = true)
    public VerifiedHoursSummary.OrganizationTotal organizationHours(
            List<String> headers, UUID organizationId) {
        authorization.account(headers);
        return rows.organizationHours(organizationId);
    }

    private void pagination(int page, int size) {
        if (page < 0 || page > 10000 || size < 1 || size > 100) throw HourClaimFailure.invalid();
    }
}
