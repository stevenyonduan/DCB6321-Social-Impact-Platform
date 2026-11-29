package edu.gatech.sip6321.account;

import java.util.UUID;

/** Shared allowlist for persisted post/comment authors. No account permissions or activity. */
public record AuthorSummary(UUID id, String firstName, String lastName, String avatarUrl) {
    @Override
    public String toString() {
        return "AuthorSummary[redacted]";
    }
}
