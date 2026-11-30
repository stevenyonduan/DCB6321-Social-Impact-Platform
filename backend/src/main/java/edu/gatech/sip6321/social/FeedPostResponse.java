package edu.gatech.sip6321.social;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public record FeedPostResponse(
        @JsonUnwrapped PostResponse post, boolean following, List<Reason> recommendationReasons) {

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Reason(Type type, UUID interestId, String interestName) {
        public enum Type {
            FOLLOWED_AUTHOR,
            MATCHED_INTEREST,
            MATCHED_POST_INTEREST
        }
    }

    static FeedPostResponse of(
            PostResponse post,
            boolean following,
            UUID interestId,
            String interestName,
            boolean directInterest) {
        var reasons = new ArrayList<Reason>(2);
        if (following) reasons.add(new Reason(Reason.Type.FOLLOWED_AUTHOR, null, null));
        if (interestId != null)
            reasons.add(
                    new Reason(
                            directInterest
                                    ? Reason.Type.MATCHED_POST_INTEREST
                                    : Reason.Type.MATCHED_INTEREST,
                            interestId,
                            interestName));
        return new FeedPostResponse(post, following, List.copyOf(reasons));
    }
}
