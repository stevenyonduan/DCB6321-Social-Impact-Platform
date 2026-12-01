package edu.gatech.sip6321.auth;

import static edu.gatech.sip6321.diagnostics.DatabaseDiagnostics.Operation.ACCOUNT_LOOKUP;

import edu.gatech.sip6321.account.AccountNotFoundException;
import edu.gatech.sip6321.account.User;
import edu.gatech.sip6321.account.UserService;
import edu.gatech.sip6321.diagnostics.DatabaseDiagnostics;
import java.time.Instant;
import java.util.Optional;
import org.springframework.dao.DataAccessException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;

/**
 * Password login reuses existing profiles; only eligible confirmed identities may be provisioned.
 */
public class LoginService {
    private final SupabaseAuthClient auth;
    private final UserService users;
    private final Instant rollout;

    public LoginService(SupabaseAuthClient auth, UserService users) {
        this(auth, users, null);
    }

    public LoginService(SupabaseAuthClient auth, UserService users, Instant rollout) {
        this.auth = auth;
        this.users = users;
        this.rollout = rollout;
    }

    public SignupResponse login(LoginRequest request) {
        return startSession(auth.login(request));
    }

    /** A signup code may start a session only for identities eligible for signup provisioning. */
    public Optional<SignupResponse> completeSignup(EmailVerificationRequest request) {
        var identity = auth.verifySignupSession(request);
        boolean released = false;
        try {
            if (!eligible(identity)) return Optional.empty();
            var response = startSession(identity);
            released = true;
            return Optional.of(response);
        } catch (LoginFailure failure) {
            // The OTP was already accepted. The caller can recover with password login.
            return Optional.empty();
        } finally {
            if (!released) auth.revokeVerificationSession(identity.session());
        }
    }

    private SignupResponse startSession(SupabaseAuthClient.VerifiedLogin identity) {
        User user;
        try {
            user =
                    DatabaseDiagnostics.operation(
                            ACCOUNT_LOOKUP, 1, () -> users.getById(identity.id()));
        } catch (AccountNotFoundException exception) {
            if (!eligible(identity)) throw LoginFailure.provisioning();
            user = new AccountProvisioning(users).create(identity);
        } catch (DataAccessException
                | CannotCreateTransactionException
                | TransactionSystemException exception) {
            throw LoginFailure.database();
        }
        if (!user.getId().equals(identity.id()) || !user.getEmail().equals(identity.email()))
            throw LoginFailure.provisioning();
        if (identity.session().expiresAt() <= Instant.now().getEpochSecond()) {
            throw LoginFailure.fromAuth(SignupFailure.upstream());
        }
        return SignupResponse.of(user, identity.session());
    }

    private boolean eligible(SupabaseAuthClient.VerifiedLogin identity) {
        return rollout != null
                && identity.createdAt() != null
                && !identity.createdAt().isBefore(rollout)
                && !identity.createdAt().isAfter(Instant.now())
                && identity.emailPassword()
                && name(identity.firstName())
                && name(identity.lastName());
    }

    private boolean name(String value) {
        return value != null
                && !value.isBlank()
                && SignupRequest.validUnicode(value)
                && value.codePointCount(0, value.length()) <= 100;
    }
}
