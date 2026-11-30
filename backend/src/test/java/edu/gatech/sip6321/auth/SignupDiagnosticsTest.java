package edu.gatech.sip6321.auth;

import static edu.gatech.sip6321.auth.SignupFixtures.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.account.AccountNotFoundException;
import edu.gatech.sip6321.account.UserService;
import edu.gatech.sip6321.diagnostics.DatabaseDiagnostics;
import java.sql.SQLException;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.transaction.CannotCreateTransactionException;

@ExtendWith(OutputCaptureExtension.class)
class SignupDiagnosticsTest {
    private final UserService users = mock(UserService.class);
    private final AccountProvisioning service = new AccountProvisioning(users);
    private static final Pattern ID_PATTERN = Pattern.compile("correlationId=([0-9a-f-]{36})");

    @Test
    void logsBothInitializationFailuresWithSameCorrelationAndNoSensitiveDetails(
            CapturedOutput output) {

        String privateMessage =
                PASSWORD
                        + " access-never-log refresh-never-log sb_publishable_private"
                        + " jdbc:postgresql://private-pooler/private-db db-password private-db-user "
                        + EMAIL
                        + " "
                        + ID;
        var sql = new SQLException(privateMessage, "08001");
        var failure = new CannotCreateTransactionException(privateMessage, sql);
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenAnswer(
                        call -> {
                            try {
                                DatabaseDiagnostics.acquire(
                                        () -> {
                                            throw sql;
                                        });
                            } catch (SQLException ignored) {
                                throw failure; // Simulates the transaction proxy failing before
                                // method entry.
                            }
                            throw new AssertionError("Expected acquisition failure");
                        });
        when(users.getById(ID)).thenThrow(failure);

        assertThatThrownBy(() -> service.create(provisioningIdentity()))
                .isInstanceOf(LoginFailure.class)
                .hasNoCause()
                .extracting("code")
                .isEqualTo("ACCOUNT_UNAVAILABLE");
        String log = output.getAll();
        assertThat(log)
                .contains(
                        "operation=account.create parentOperation=none attempt=1 event=failure connectionAcquired=false",
                        "operation=account.lookup parentOperation=none attempt=2 event=failure connectionAcquired=unknown",
                        "exception=CannotCreateTransactionException sqlException=SQLException sqlState=08001");
        assertThat(ID_PATTERN.matcher(log).results().map(match -> match.group(1)).distinct())
                .hasSize(1);
        assertThat(log)
                .doesNotContain(
                        PASSWORD,
                        "access-never-log",
                        "refresh-never-log",
                        "sb_publishable_private",
                        "jdbc:postgresql:",
                        "private-pooler",
                        "private-db",
                        "db-password",
                        "private-db-user",
                        EMAIL,
                        ID.toString(),
                        "Jane",
                        "Doe",
                        "Caused by:");

        verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
        verify(users).getById(ID);
        verifyNoMoreInteractions(users);
    }

    @Test
    void successfulRetryLogsLookupAndSecondCreateWithoutChangingCallOrder(CapturedOutput output) {

        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new CannotCreateTransactionException("do-not-log"))
                .thenReturn(account());
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        assertThat(service.create(provisioningIdentity()).getId()).isEqualTo(ID);
        var order = inOrder(users);
        order.verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
        order.verify(users).getById(ID);
        order.verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
        String log = output.getAll();
        assertThat(log)
                .contains(
                        "operation=account.create parentOperation=none attempt=1 event=failure",
                        "operation=account.lookup parentOperation=none attempt=2 event=success",
                        "operation=account.create parentOperation=none attempt=2 event=success")
                .doesNotContain("do-not-log");
        assertThat(ID_PATTERN.matcher(log).results().map(match -> match.group(1)).distinct())
                .hasSize(1);
    }

    @Test
    void separateProvisioningAttemptsGetDifferentServerCorrelationIds(CapturedOutput output) {

        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe")).thenReturn(account());
        service.create(provisioningIdentity());
        service.create(provisioningIdentity());
        assertThat(
                        ID_PATTERN
                                .matcher(output.getAll())
                                .results()
                                .map(match -> match.group(1))
                                .distinct())
                .hasSize(2);
    }
}
