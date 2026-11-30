package edu.gatech.sip6321.auth;

import com.fasterxml.jackson.annotation.JsonCreator;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.Set;
import tools.jackson.databind.JsonNode;

public record ResendVerificationRequest(@NotBlank @Email @Size(max = 255) String email) {
    @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
    public static ResendVerificationRequest fromJson(JsonNode node) {
        VerificationService.fields(node, Set.of("email"));
        return new ResendVerificationRequest(node.path("email").asString());
    }

    @Override
    public String toString() {
        return "ResendVerificationRequest[redacted]";
    }
}
