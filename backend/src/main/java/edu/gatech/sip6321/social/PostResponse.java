package edu.gatech.sip6321.social;

import edu.gatech.sip6321.account.AuthorSummary;
import edu.gatech.sip6321.account.interests.InterestOption;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record PostResponse(
        UUID id,
        UUID authorId,
        AuthorSummary author,
        UUID organizationId,
        String textContent,
        String imageReference,
        Instant createdAt,
        Instant updatedAt,
        long likeCount,
        long commentCount,
        boolean liked,
        boolean saved,
        AuthorType authorType,
        OrganizationSummary organization,
        List<InterestOption> interestTags) {
    public enum AuthorType {
        MEMBER,
        ORGANIZATION
    }

    public record OrganizationSummary(UUID id, String name) {}

    PostResponse withInterestTags(List<InterestOption> tags) {
        return new PostResponse(
                id,
                authorId,
                author,
                organizationId,
                textContent,
                imageReference,
                createdAt,
                updatedAt,
                likeCount,
                commentCount,
                liked,
                saved,
                authorType,
                organization,
                List.copyOf(tags));
    }

    /** Scalar JPQL projection keeps author data in the same paginated SQL query. */
    public PostResponse(
            UUID id,
            UUID authorId,
            UUID organizationId,
            String textContent,
            String imageReference,
            Instant createdAt,
            Instant updatedAt,
            long likeCount,
            long commentCount,
            boolean liked,
            boolean saved,
            String firstName,
            String lastName,
            String avatarUrl,
            String organizationName) {
        this(
                id,
                authorId,
                new AuthorSummary(authorId, firstName, lastName, avatarUrl),
                organizationId,
                textContent,
                imageReference,
                createdAt,
                updatedAt,
                likeCount,
                commentCount,
                liked,
                saved,
                organizationId == null ? AuthorType.MEMBER : AuthorType.ORGANIZATION,
                organizationId == null
                        ? null
                        : new OrganizationSummary(organizationId, organizationName),
                List.of());
    }
}
