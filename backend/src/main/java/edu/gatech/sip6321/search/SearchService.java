package edu.gatech.sip6321.search;

import edu.gatech.sip6321.auth.MemberProfileResponse;
import edu.gatech.sip6321.opportunity.OpportunityCard;
import edu.gatech.sip6321.organization.OrganizationAuthorization;
import edu.gatech.sip6321.organization.OrganizationResponse;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class SearchService {
    private final OrganizationAuthorization authorization;
    private final SearchRepository repository;
    private final Clock clock;

    SearchService(
            OrganizationAuthorization authorization, SearchRepository repository, Clock clock) {
        this.authorization = authorization;
        this.repository = repository;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public SearchPage<MemberProfileResponse> people(List<String> headers, SearchQuery query) {
        authorization.account(headers);
        return SearchPage.of(
                repository.people(query.text(), PageRequest.of(query.page(), query.size())), query);
    }

    @Transactional(readOnly = true)
    public SearchPage<OrganizationResponse> organizations(List<String> headers, SearchQuery query) {
        authorization.account(headers);
        return SearchPage.of(
                repository.organizations(query.text(), PageRequest.of(query.page(), query.size())),
                query);
    }

    @Transactional(readOnly = true)
    public SearchPage<OpportunityCard> opportunities(List<String> headers, SearchQuery query) {
        authorization.account(headers);
        return SearchPage.of(
                repository.opportunities(
                        query.text(),
                        clock.instant().truncatedTo(ChronoUnit.MICROS),
                        PageRequest.of(query.page(), query.size())),
                query);
    }
}
