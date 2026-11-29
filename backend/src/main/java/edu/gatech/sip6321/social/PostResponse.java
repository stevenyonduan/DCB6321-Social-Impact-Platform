package edu.gatech.sip6321.social;

import edu.gatech.sip6321.account.AuthorSummary;
import java.time.Instant;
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
        boolean saved) {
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
            String avatarUrl) {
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
                saved);
    }
}
