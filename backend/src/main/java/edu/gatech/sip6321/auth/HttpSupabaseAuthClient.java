package edu.gatech.sip6321.auth;

import jakarta.validation.Validator;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

public final class HttpSupabaseAuthClient implements SupabaseAuthClient {
    private final HttpClient http;
    private final ObjectMapper json;
    private final Validator validator;
    private final URI base;
    private final String key;
    private final Duration timeout;

    HttpSupabaseAuthClient(
            HttpClient http,
            ObjectMapper json,
            Validator validator,
            URI base,
            String key,
            Duration timeout) {
        this.http = http;
        this.json = json;
        this.validator = validator;
        this.base = base;
        this.key = key;
        this.timeout = timeout;
    }

    @Override
    public SignupPendingResponse signup(SignupRequest request) {
        var body =
                Map.of(
                        "email",
                        request.email(),
                        "password",
                        request.password(),
                        "data",
                        Map.of("first_name", request.firstName(), "last_name", request.lastName()));
        JsonNode signup;
        try {
            signup =
                    exchange(
                            builder("/auth/v1/signup")
                                    .header("Content-Type", "application/json")
                                    .POST(
                                            HttpRequest.BodyPublishers.ofString(
                                                    json.writeValueAsString(body)))
                                    .build(),
                            true);
        } catch (SignupFailure failure) {
            if ("SIGNUP_CONFLICT".equals(failure.code())) return SignupPendingResponse.pending();
            throw failure;
        }
        // A confirmation-enabled signup is user-only. Never trust its UUID for provisioning.
        if (signup.hasNonNull("access_token")
                || signup.hasNonNull("refresh_token")
                || signup.hasNonNull("session")) throw SignupFailure.upstream();
        JsonNode user = signup.has("user") ? signup.path("user") : signup;
        identityId(user);
        identityEmail(user);
        return SignupPendingResponse.pending();
    }

    @Override
    public VerifiedLogin login(LoginRequest request) {
        try {
            JsonNode session =
                    exchange(
                            builder("/auth/v1/token?grant_type=password")
                                    .header("Content-Type", "application/json")
                                    .POST(
                                            HttpRequest.BodyPublishers.ofString(
                                                    json.writeValueAsString(
                                                            Map.of(
                                                                    "email",
                                                                    request.email(),
                                                                    "password",
                                                                    request.password()))))
                                    .build(),
                            false,
                            true);
            return loginIdentity(verifySession(session));
        } catch (SignupFailure failure) {
            throw LoginFailure.fromAuth(failure);
        }
    }

    private VerifiedLogin loginIdentity(ValidatedSession verified) {
        var identity = verified.identity();
        JsonNode user = verified.user();
        return new VerifiedLogin(
                identity.id(),
                identity.email(),
                identity.session(),
                optionalInstant(user, "created_at"),
                emailPassword(user),
                metadataName(user, "first_name"),
                metadataName(user, "last_name"));
    }

    @Override
    public UUID verifyAccessToken(String accessToken) {
        try {
            JsonNode user =
                    exchange(
                            builder("/auth/v1/user")
                                    .header("Authorization", "Bearer " + accessToken)
                                    .GET()
                                    .build(),
                            false,
                            false,
                            true);
            if (!confirmed(user)) {
                throw ProfileFailure.unauthorized();
            }
            identityEmail(user);
            return identityId(user);
        } catch (SignupFailure failure) {
            throw ProfileFailure.fromAuth(failure);
        }
    }

    private ValidatedSession verifySession(JsonNode signup) {
        JsonNode user = signup.path("user");
        UUID id = identityId(user);
        String email = identityEmail(user);
        String access = token(signup, "access_token");
        String refresh = token(signup, "refresh_token");
        if (!"bearer".equalsIgnoreCase(signup.path("token_type").asString(""))) {
            throw SignupFailure.upstream();
        }
        long expiresIn = positiveLong(signup, "expires_in");
        long expiresAt = positiveLong(signup, "expires_at");
        if (expiresAt <= Instant.now().getEpochSecond()) {
            throw SignupFailure.upstream();
        }
        JsonNode verified =
                exchange(
                        builder("/auth/v1/user")
                                .header("Authorization", "Bearer " + access)
                                .GET()
                                .build(),
                        false);
        if (!id.equals(identityId(verified))
                || !email.equals(identityEmail(verified))
                || !confirmed(verified)) {
            throw SignupFailure.upstream();
        }
        return new ValidatedSession(
                new VerifiedSession(
                        id, email, new Session(access, refresh, "bearer", expiresIn, expiresAt)),
                verified);
    }

    private record ValidatedSession(VerifiedSession identity, JsonNode user) {
        @Override
        public String toString() {
            return "ValidatedSession[redacted]";
        }
    }

    @Override
    public void verifyEmail(EmailVerificationRequest request) {
        revokeVerificationSession(verifySignupSession(request).session());
    }

    @Override
    public VerifiedLogin verifySignupSession(EmailVerificationRequest request) {
        JsonNode response =
                exchange(
                        builder("/auth/v1/verify")
                                .header("Content-Type", "application/json")
                                .POST(
                                        HttpRequest.BodyPublishers.ofString(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "type",
                                                                "signup",
                                                                "email",
                                                                request.email(),
                                                                "token",
                                                                request.code()))))
                                .build(),
                        false);
        var verified = verifySession(response);
        if (!verified.identity().email().equalsIgnoreCase(request.email()))
            throw SignupFailure.upstream();
        return loginIdentity(verified);
    }

    @Override
    public void revokeVerificationSession(Session session) {
        var pending =
                http.sendAsync(
                        builder("/auth/v1/logout?scope=local")
                                .header("Authorization", "Bearer " + session.accessToken())
                                .POST(HttpRequest.BodyPublishers.noBody())
                                .build(),
                        info -> new LimitedBodySubscriber());
        try {
            var response = pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            // Confirmation has already succeeded: revocation is best effort and must not
            // make a consumed OTP look unsuccessful. No unrelated sessions are revoked.
            if (response.statusCode() != 204 && response.statusCode() != 200) return;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException | TimeoutException exception) {
            // Do not retain/log provider output or verification credentials.
        } finally {
            pending.cancel(true);
        }
    }

    @Override
    public void resendVerification(ResendVerificationRequest request) {
        JsonNode response =
                exchange(
                        builder("/auth/v1/resend")
                                .header("Content-Type", "application/json")
                                .POST(
                                        HttpRequest.BodyPublishers.ofString(
                                                json.writeValueAsString(
                                                        Map.of(
                                                                "type",
                                                                "signup",
                                                                "email",
                                                                request.email()))))
                                .build(),
                        false);
        // Email resend returns an empty object (SMS may include message_id). Reject sessions
        // or unrelated response shapes rather than treating them as confirmation delivery.
        for (String field : response.propertyNames()) {
            if (!field.equals("message_id")) throw SignupFailure.upstream();
        }
        if (response.hasNonNull("message_id") && !response.path("message_id").isString())
            throw SignupFailure.upstream();
    }

    private boolean confirmed(JsonNode user) {
        return user.path("is_anonymous").isBoolean()
                && !user.path("is_anonymous").asBoolean()
                && optionalInstant(user, "email_confirmed_at") != null
                && !optionalInstant(user, "email_confirmed_at").isAfter(Instant.now());
    }

    private Instant optionalInstant(JsonNode user, String field) {
        if (!user.path(field).isString()) return null;
        try {
            return Instant.parse(user.path(field).asString());
        } catch (java.time.format.DateTimeParseException exception) {
            return null;
        }
    }

    private String metadataName(JsonNode user, String name) {
        JsonNode value = user.path("user_metadata").path(name);
        return value.isString() ? value.asString() : null;
    }

    private boolean emailPassword(JsonNode user) {
        JsonNode identities = user.path("identities");
        JsonNode providers = user.path("app_metadata").path("providers");
        if (!"email".equals(user.path("app_metadata").path("provider").asString(""))
                || !providers.isArray()
                || providers.size() != 1
                || !"email".equals(providers.get(0).asString(""))
                || !identities.isArray()
                || identities.isEmpty()) return false;
        for (JsonNode identity : identities) {
            if (!"email".equals(identity.path("provider").asString(""))) return false;
            if (identity.has("user_id")
                    && !identity.path("user_id").asString("").equals(user.path("id").asString("")))
                return false;
        }
        return true;
    }

    private HttpRequest.Builder builder(String path) {
        return HttpRequest.newBuilder(base.resolve(path))
                .timeout(timeout)
                .header("apikey", key)
                .header("Accept", "application/json");
    }

    private JsonNode exchange(HttpRequest request, boolean signup) {
        return exchange(request, signup, false);
    }

    private JsonNode exchange(HttpRequest request, boolean signup, boolean login) {
        return exchange(request, signup, login, false);
    }

    private JsonNode exchange(HttpRequest request, boolean signup, boolean login, boolean profile) {
        var pending = http.sendAsync(request, info -> new LimitedBodySubscriber());
        try {
            // Includes the entire response body, even if the peer sends headers then stalls.
            var response = pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            int status = response.statusCode();
            if (profile && status == 401) {
                throw ProfileFailure.unauthorized();
            }
            if (status == 429) {
                throw new SignupFailure(429, "AUTH_RATE_LIMITED", "Please try again later.");
            }
            if (status >= 500) {
                throw SignupFailure.unavailable();
            }
            String contentType = response.headers().firstValue("Content-Type").orElse("");
            if (!contentType.split(";", 2)[0].trim().equalsIgnoreCase("application/json")) {
                throw SignupFailure.upstream();
            }
            JsonNode node;
            try {
                node = json.readTree(response.body());
            } catch (RuntimeException exception) {
                throw SignupFailure.upstream();
            }
            if (node == null || !node.isObject()) {
                throw SignupFailure.upstream();
            }
            if (status < 200 || status >= 300) {
                String code = node.path("code").asString("");
                // Unversioned Auth uses numeric code + symbolic error_code; newer responses
                // use symbolic code. A present error_code takes precedence, even if invalid.
                String errorCode =
                        node.has("error_code") ? node.path("error_code").asString("") : code;
                if (login
                        && (status == 400 || status == 401 || status == 422)
                        && Set.of("invalid_credentials", "email_not_confirmed", "user_banned")
                                .contains(errorCode)) {
                    throw LoginFailure.credentials();
                }
                if ((status == 400
                                || status == 401
                                || status == 403
                                || status == 404
                                || status == 422)
                        && request.uri().getPath().equals("/auth/v1/verify")
                        && Set.of(
                                        "otp_expired",
                                        "otp_disabled",
                                        "invalid_credentials",
                                        "validation_failed",
                                        "email_not_confirmed")
                                .contains(errorCode)) {
                    throw new SignupFailure(
                            400,
                            "VERIFICATION_INVALID",
                            "The verification code is invalid or expired.");
                }
                if ((status == 400 || status == 404 || status == 422)
                        && request.uri().getPath().equals("/auth/v1/resend")
                        && Set.of(
                                        "user_not_found",
                                        "email_not_found",
                                        "email_already_confirmed",
                                        "user_already_exists")
                                .contains(errorCode)) return json.createObjectNode();
                if (signup && (status == 400 || status == 422)) {
                    if (Set.of("user_already_exists", "email_exists").contains(errorCode)) {
                        throw SignupFailure.conflict();
                    }
                    if (Set.of(
                                    "weak_password",
                                    "email_address_invalid",
                                    "validation_failed",
                                    "email_address_not_authorized")
                            .contains(errorCode)) {
                        throw SignupFailure.invalid();
                    }
                }
                // Invalid API keys, disabled signup, CAPTCHA requirements and failed session
                // validation are upstream/configuration failures, never client authentication.
                throw SignupFailure.upstream();
            }
            return node;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw SignupFailure.unavailable();
        } catch (TimeoutException exception) {
            throw SignupFailure.unavailable();
        } catch (ExecutionException exception) {
            if (exception.getCause() instanceof SignupFailure failure) {
                throw failure;
            }
            throw SignupFailure.unavailable();
        } finally {
            pending.cancel(true);
        }
    }

    private UUID identityId(JsonNode user) {
        try {
            String value = user.path("id").asString("");
            UUID id = UUID.fromString(value);
            if (!id.toString().equalsIgnoreCase(value)) {
                throw SignupFailure.upstream();
            }
            return id;
        } catch (IllegalArgumentException exception) {
            throw SignupFailure.upstream();
        }
    }

    private String identityEmail(JsonNode user) {
        JsonNode value = user.path("email");
        if (!value.isString()) {
            throw SignupFailure.upstream();
        }
        String email = value.asString();
        if (!email.equals(email.strip())
                || email.indexOf(0) >= 0
                || !validator.validateValue(SignupRequest.class, "email", email).isEmpty()) {
            throw SignupFailure.upstream();
        }
        return email;
    }

    private String token(JsonNode node, String name) {
        JsonNode value = node.path(name);
        if (!value.isString()
                || value.asString().isBlank()
                || value.asString().length() > 16384
                || value.asString().chars().anyMatch(c -> c <= 32 || c >= 127)) {
            throw SignupFailure.upstream();
        }
        return value.asString();
    }

    private long positiveLong(JsonNode node, String name) {
        JsonNode value = node.path(name);
        if (!value.isIntegralNumber() || !value.canConvertToLong() || value.asLong() <= 0) {
            throw SignupFailure.upstream();
        }
        return value.asLong();
    }

    /** Bound bytes before buffering/parsing any upstream body, including error responses. */
    private static final class LimitedBodySubscriber
            implements HttpResponse.BodySubscriber<byte[]> {
        private final HttpResponse.BodySubscriber<byte[]> delegate =
                HttpResponse.BodySubscribers.ofByteArray();
        private Flow.Subscription subscription;
        private int received;

        @Override
        public CompletionStage<byte[]> getBody() {
            return delegate.getBody();
        }

        @Override
        public void onSubscribe(Flow.Subscription value) {
            subscription = value;
            delegate.onSubscribe(value);
        }

        @Override
        public void onNext(List<ByteBuffer> buffers) {
            for (ByteBuffer buffer : buffers) {
                if (buffer.remaining() > 65536 - received) {
                    subscription.cancel();
                    delegate.onError(SignupFailure.upstream());
                    return;
                }
                received += buffer.remaining();
            }
            delegate.onNext(buffers);
        }

        @Override
        public void onError(Throwable throwable) {
            delegate.onError(throwable);
        }

        @Override
        public void onComplete() {
            delegate.onComplete();
        }
    }
}
