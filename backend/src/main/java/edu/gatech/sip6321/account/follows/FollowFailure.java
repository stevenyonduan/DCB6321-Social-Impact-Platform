package edu.gatech.sip6321.account.follows;

/** Fixed public messages only. */
public final class FollowFailure extends RuntimeException {
    private final String code;

    private FollowFailure(String code, String message) {
        super(message);
        this.code = code;
    }

    public String code() {
        return code;
    }

    public static FollowFailure invalid() {
        return new FollowFailure(
                "INVALID_REQUEST",
                "Supply a valid target UUID without a body or query parameters.");
    }

    public static FollowFailure self() {
        return new FollowFailure("SELF_FOLLOW_NOT_ALLOWED", "You cannot follow yourself.");
    }
}
