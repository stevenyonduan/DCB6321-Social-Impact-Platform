package edu.gatech.sip6321.auth;

import jakarta.validation.Valid;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class AuthenticationController {
    private final SignupService signup;

    private final LoginService login;
    private final VerificationService verification;

    public AuthenticationController(
            SignupService signup, LoginService login, VerificationService verification) {
        this.signup = signup;
        this.login = login;
        this.verification = verification;
    }

    @PostMapping(
            path = "/api/auth/login",
            consumes = "application/json",
            produces = "application/json")
    public ResponseEntity<SignupResponse> login(@Valid @RequestBody LoginRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(login.login(request));
    }

    @PostMapping(
            path = "/api/auth/signup",
            consumes = "application/json",
            produces = "application/json")
    public ResponseEntity<SignupPendingResponse> signup(@Valid @RequestBody SignupRequest request) {
        return ResponseEntity.status(202)
                .cacheControl(CacheControl.noStore())
                .body(signup.signup(request));
    }

    @PostMapping(
            path = "/api/auth/verify-email",
            consumes = "application/json",
            produces = "application/json")
    public ResponseEntity<VerificationService.Result> verify(
            @Valid @RequestBody EmailVerificationRequest request) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(verification.verify(request));
    }

    @PostMapping(
            path = "/api/auth/complete-signup",
            consumes = "application/json",
            produces = "application/json")
    public ResponseEntity<?> completeSignup(@Valid @RequestBody EmailVerificationRequest request) {
        Object result =
                login.completeSignup(request)
                        .<Object>map(session -> session)
                        .orElseGet(() -> new VerificationService.Result("EMAIL_VERIFIED"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    }

    @PostMapping(
            path = "/api/auth/resend-verification",
            consumes = "application/json",
            produces = "application/json")
    public ResponseEntity<VerificationService.Result> resend(
            @Valid @RequestBody ResendVerificationRequest request) {
        return ResponseEntity.accepted()
                .cacheControl(CacheControl.noStore())
                .body(verification.resend(request));
    }
}
