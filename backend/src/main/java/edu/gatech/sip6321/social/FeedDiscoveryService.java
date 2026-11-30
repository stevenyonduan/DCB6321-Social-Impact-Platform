package edu.gatech.sip6321.social;

import edu.gatech.sip6321.account.interests.InterestRepository;
import edu.gatech.sip6321.organization.OrganizationAuthorization;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
class FeedDiscoveryService {
    private final OrganizationAuthorization auth;
    private final InterestRepository interests;
    private final FeedDiscoveryRepository repository;

    FeedDiscoveryService(
            OrganizationAuthorization auth,
            InterestRepository interests,
            FeedDiscoveryRepository repository) {
        this.auth = auth;
        this.interests = interests;
        this.repository = repository;
    }

    @Transactional(readOnly = true)
    public SocialPage<FeedPostResponse> discover(
            List<String> headers,
            int page,
            int size,
            String sort,
            String authorType,
            String following,
            String interestIds,
            String recommendedOnly) {
        var viewer = auth.account(headers).id();
        if (page < 0 || page > 10000 || size < 1 || size > 100) throw SocialFailure.invalid();
        var criteria =
                FeedCriteria.parse(sort, authorType, following, interestIds, recommendedOnly);
        interests.requireKnownIds(criteria.interestIds());
        var results = repository.discover(viewer, criteria, PageRequest.of(page, size));
        return new SocialPage<>(results.getContent(), page, size, results.hasNext());
    }
}
