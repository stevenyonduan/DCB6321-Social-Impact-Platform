package edu.gatech.sip6321.auth;

import java.util.UUID;

public interface SupabaseAuthClient {
    SignupPendingResponse signup(SignupRequest request);

    void verifyEmail(EmailVerificationRequest request);

    VerifiedLogin verifySignupSession(EmailVerificationRequest request);

    void revokeVerificationSession(Session session);

    void resendVerification(ResendVerificationRequest request);

    VerifiedLogin login(LoginRequest request);

    /** UUID returned only after Supabase authenticates the access token. */
    UUID verifyAccessToken(String accessToken);

    /** Constructed only after authenticated user lookup verifies the session identity. */
    record VerifiedLogin(
            UUID id,
            String email,
            Session session,
            java.time.Instant createdAt,
            boolean emailPassword,
            String firstName,
            String lastName) {
        public VerifiedLogin(UUID id, String email, Session session) {
            this(id, email, session, null, false, null, null);
        }

        @Override
        public String toString() {
            return "VerifiedLogin[redacted]";
        }
    }

    record Session(
            String accessToken,
            String refreshToken,
            String tokenType,
            long expiresIn,
            long expiresAt) {
        @Override
        public String toString() {
            return "Session[redacted]";
        }
    }

    /**
     * Only constructed after checking an Auth session against Supabase's authenticated user API.
     */
    record VerifiedSession(UUID id, String email, Session session) {
        @Override
        public String toString() {
            return "VerifiedSession[redacted]";
        }
    }
}
