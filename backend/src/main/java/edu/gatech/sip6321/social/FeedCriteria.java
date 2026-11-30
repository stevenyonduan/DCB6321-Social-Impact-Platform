package edu.gatech.sip6321.social;

import java.util.Set;
import java.util.UUID;

record FeedCriteria(
        boolean recommendedSort,
        PostResponse.AuthorType authorType,
        Boolean following,
        Set<UUID> interestIds,
        boolean recommendedOnly) {

    static FeedCriteria parse(
            String sort,
            String authorType,
            String following,
            String interestIds,
            String recommendedOnly) {
        boolean ranked =
                switch (sort) {
                    case "recommended" -> true;
                    case "newest" -> false;
                    case null -> false;
                    default -> throw SocialFailure.invalid();
                };
        var author =
                switch (authorType) {
                    case "member" -> PostResponse.AuthorType.MEMBER;
                    case "organization" -> PostResponse.AuthorType.ORGANIZATION;
                    case null -> null;
                    default -> throw SocialFailure.invalid();
                };
        Boolean follow =
                switch (following) {
                    case "following" -> true;
                    case "not-following" -> false;
                    case null -> null;
                    default -> throw SocialFailure.invalid();
                };
        boolean only =
                switch (recommendedOnly) {
                    case "true" -> true;
                    case "false" -> false;
                    case null -> false;
                    default -> throw SocialFailure.invalid();
                };
        return new FeedCriteria(ranked, author, follow, SocialBody.interestIds(interestIds), only);
    }
}
