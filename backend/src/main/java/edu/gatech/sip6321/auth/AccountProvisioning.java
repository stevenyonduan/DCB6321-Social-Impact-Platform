package edu.gatech.sip6321.auth;

import static edu.gatech.sip6321.diagnostics.DatabaseDiagnostics.Operation.ACCOUNT_CREATE;
import static edu.gatech.sip6321.diagnostics.DatabaseDiagnostics.Operation.ACCOUNT_LOOKUP;

import edu.gatech.sip6321.account.AccountNotFoundException;
import edu.gatech.sip6321.account.DuplicateAccountException;
import edu.gatech.sip6321.account.User;
import edu.gatech.sip6321.account.UserService;
import edu.gatech.sip6321.diagnostics.DatabaseDiagnostics;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;

/** No outer transaction. Each UserService call returns only after its own transaction commits. */
final class AccountProvisioning {
    private final UserService users;

    AccountProvisioning(UserService users) {
        this.users = users;
    }

    User create(SupabaseAuthClient.VerifiedLogin identity) {
        return DatabaseDiagnostics.signup(() -> createWithDiagnostics(identity));
    }

    private User createWithDiagnostics(SupabaseAuthClient.VerifiedLogin identity) {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                User user = attempt == 0 ? null : matching(identity, attempt + 1);
                if (user == null) {
                    int currentAttempt = attempt + 1;
                    user =
                            DatabaseDiagnostics.operation(
                                    ACCOUNT_CREATE,
                                    currentAttempt,
                                    () ->
                                            users.createStandardAccount(
                                                    identity.id(),
                                                    identity.email(),
                                                    identity.firstName(),
                                                    identity.lastName()));
                }
                return user;
            } catch (DuplicateAccountException exception) {
                try {
                    User existing = matching(identity, attempt + 1);
                    if (existing != null) return existing;
                    throw LoginFailure.provisioning();
                } catch (DataAccessException
                        | CannotCreateTransactionException
                        | TransactionSystemException failure) {
                    throw LoginFailure.database();
                }
            } catch (TransientDataAccessException
                    | DataAccessResourceFailureException
                    | CannotCreateTransactionException
                    | TransactionSystemException exception) {
                if (attempt == 1) throw LoginFailure.database();
            } catch (DataAccessException exception) {
                throw LoginFailure.database();
            }
        }
        throw LoginFailure.database();
    }

    private User matching(SupabaseAuthClient.VerifiedLogin identity, int attempt) {
        return DatabaseDiagnostics.operation(
                ACCOUNT_LOOKUP,
                attempt,
                () -> {
                    try {
                        User user = users.getById(identity.id());
                        if (!user.getId().equals(identity.id())
                                || !user.getEmail().equals(identity.email()))
                            throw LoginFailure.provisioning();
                        // Never overwrite a concurrent account's data or permissions.
                        return user;
                    } catch (AccountNotFoundException exception) {
                        return null;
                    }
                });
    }
}
