package edu.gatech.sip6321.auth;

import edu.gatech.sip6321.account.User;
import java.util.UUID;

/** Fields approved for other signed-in members; avatarUrl can be a private object reference. */
public record MemberProfileResponse(
        UUID id, String firstName, String lastName, String bio, String avatarUrl) {
    public static MemberProfileResponse of(User user) {
        return new MemberProfileResponse(
                user.getId(),
                user.getFirstName(),
                user.getLastName(),
                user.getBio(),
                user.getAvatarUrl());
    }

    @Override
    public String toString() {
        return "MemberProfileResponse[redacted]";
    }
}
