package edu.gatech.sip6321.opportunity;

import edu.gatech.sip6321.account.interests.InterestRepository;
import edu.gatech.sip6321.organization.OrganizationAuthorization;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class OpportunityDiscoveryService {
    private final OrganizationAuthorization authorization;
    private final InterestRepository interests;
    private final OpportunityListingRepository listings;
    private final Clock clock;

    OpportunityDiscoveryService(
            OrganizationAuthorization authorization,
            InterestRepository interests,
            OpportunityListingRepository listings,
            Clock clock) {
        this.authorization = authorization;
        this.interests = interests;
        this.listings = listings;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public OpportunityListingPage list(
            List<String> headers,
            String startDate,
            String endDate,
            String interestIds,
            String sort,
            int page,
            int size) {
        var member = authorization.account(headers);
        UUID recommendedFor =
                switch (sort) {
                    case null -> null;
                    case "soonest" -> null;
                    case "recommended" -> member.id();
                    default -> throw OpportunityFailure.invalid();
                };
        if (page < 0 || page > 10000 || size < 1 || size > 100) throw OpportunityFailure.invalid();
        var start = date(startDate);
        var end = date(endDate);
        if (start != null && end != null && start.isAfter(end)) throw OpportunityFailure.invalid();
        var ids = ids(interestIds);
        interests.requireKnownIds(ids);
        var cutoff = clock.instant().truncatedTo(ChronoUnit.MICROS);
        var result =
                listings.upcoming(
                        cutoff,
                        start == null ? null : start.atStartOfDay(ZoneOffset.UTC).toInstant(),
                        end == null
                                ? null
                                : end.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant(),
                        ids,
                        recommendedFor,
                        PageRequest.of(page, size));
        return new OpportunityListingPage(result.getContent(), page, size, result.hasNext());
    }

    private static LocalDate date(String value) {
        if (value == null) return null;
        try {
            if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw OpportunityFailure.invalid();
            var date = LocalDate.parse(value);
            if (date.getYear() < 1) throw OpportunityFailure.invalid();
            return date;
        } catch (DateTimeException exception) {
            throw OpportunityFailure.invalid();
        }
    }

    private static Set<UUID> ids(String value) {
        if (value == null) return Set.of();
        var ids = new HashSet<UUID>();
        try {
            for (String text : value.split(",", -1)) {
                if (text.length() != 36) throw OpportunityFailure.invalid();
                UUID id = UUID.fromString(text);
                if (!id.toString().equalsIgnoreCase(text)) throw OpportunityFailure.invalid();
                ids.add(id);
            }
        } catch (IllegalArgumentException exception) {
            throw OpportunityFailure.invalid();
        }
        return Set.copyOf(ids);
    }
}
