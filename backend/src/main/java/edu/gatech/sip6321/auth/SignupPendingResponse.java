package edu.gatech.sip6321.auth;

/** Deliberately carries no identity or session, including for obfuscated duplicate signups. */
public record SignupPendingResponse(String status) {
    public static SignupPendingResponse pending() {
        return new SignupPendingResponse("VERIFICATION_REQUIRED");
    }
}
