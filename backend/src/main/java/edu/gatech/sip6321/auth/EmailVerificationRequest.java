package edu.gatech.sip6321.auth;

import com.fasterxml.jackson.annotation.JsonCreator;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Set;
import tools.jackson.databind.JsonNode;

public record EmailVerificationRequest(
        @NotBlank @Email @Size(max = 255) String email,
        @NotBlank @Pattern(regexp = "[0-9]{6,10}") String code) {
    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static EmailVerificationRequest fromJson(JsonNode node) {
        VerificationService.fields(node, Set.of("email", "code"));
        return new EmailVerificationRequest(
                node.path("email").asString(), node.path("code").asString());
    }

    @Override
    public String toString() {
        return "EmailVerificationRequest[redacted]";
    }
}
