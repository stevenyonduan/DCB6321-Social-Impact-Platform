package edu.gatech.sip6321.auth;

import java.util.Set;
import tools.jackson.databind.JsonNode;

/** Auth operations only: never provisions accounts or releases verification sessions. */
public class VerificationService {
    private final SupabaseAuthClient auth;

    public VerificationService(SupabaseAuthClient auth) {
        this.auth = auth;
    }

    public record Result(String status) {}

    public Result verify(EmailVerificationRequest request) {
        auth.verifyEmail(request);
        return new Result("EMAIL_VERIFIED");
    }

    public Result resend(ResendVerificationRequest request) {
        auth.resendVerification(request);
        return new Result("VERIFICATION_REQUEST_ACCEPTED");
    }

    static void fields(JsonNode node, Set<String> fields) {
        if (!node.isObject() || !fields.equals(Set.copyOf(node.propertyNames())))
            throw SignupFailure.invalid();
        for (String field : fields) {
            if (!node.path(field).isString()
                    || !SignupRequest.validUnicode(node.path(field).asString()))
                throw SignupFailure.invalid();
        }
        String email = node.path("email").asString();
        if (!email.equals(email.strip())) throw SignupFailure.invalid();
    }
}
