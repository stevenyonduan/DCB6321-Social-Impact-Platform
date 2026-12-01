package edu.gatech.sip6321.auth;

import static edu.gatech.sip6321.auth.SignupFixtures.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.account.AccountNotFoundException;
import edu.gatech.sip6321.account.UserService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.InvalidDataAccessResourceUsageException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;

@ExtendWith(OutputCaptureExtension.class)
class LoginServiceTest {
    private final SupabaseAuthClient auth = mock(SupabaseAuthClient.class);
    private final UserService users = mock(UserService.class);
    private final LoginService service = new LoginService(auth, users);
    private final LoginRequest request = new LoginRequest(EMAIL, PASSWORD);

    private void authenticated() {
        when(auth.login(request))
                .thenReturn(new SupabaseAuthClient.VerifiedLogin(ID, EMAIL, identity().session()));
    }

    @Test
    void successOnlyReadsByVerifiedUuid(CapturedOutput output) {
        authenticated();
        when(users.getById(ID)).thenReturn(account());
        var result = service.login(request);
        assertThat(result.user().id()).isEqualTo(ID);
        assertThat(result.user().role().name()).isEqualTo("STANDARD");
        assertThat(result.session().accessToken()).isEqualTo("access-never-log");
        var order = inOrder(auth, users);
        order.verify(auth).login(request);
        order.verify(users).getById(ID);
        verifyNoMoreInteractions(auth, users);
        assertThat(output.getAll() + request + result)
                .doesNotContain(PASSWORD, "access-never-log", "refresh-never-log");
    }

    @Test
    void authFailureNeverTouchesAccounts() {
        when(auth.login(request)).thenThrow(LoginFailure.credentials());
        assertThatThrownBy(() -> service.login(request))
                .isInstanceOf(LoginFailure.class)
                .extracting("code")
                .isEqualTo("INVALID_CREDENTIALS");
        verifyNoInteractions(users);
    }

    @Test
    void missingAccountIsNeverProvisioned() {
        authenticated();
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        assertThatThrownBy(() -> service.login(request))
                .isInstanceOf(LoginFailure.class)
                .hasNoCause()
                .extracting("code")
                .isEqualTo("ACCOUNT_PROVISIONING_REQUIRED");
        verify(users).getById(ID);
        verifyNoMoreInteractions(users);
    }

    @Test
    void databaseFailuresAreSanitizedWithoutRetriesOrWrites(CapturedOutput output) {
        authenticated();
        String secret =
                PASSWORD
                        + " access-never-log refresh-never-log sb_publishable_private jdbc:postgresql://private/db";
        for (RuntimeException failure :
                new RuntimeException[] {
                    new DataAccessResourceFailureException(secret),
                            new InvalidDataAccessResourceUsageException(secret),
                    new CannotCreateTransactionException(secret),
                            new TransactionSystemException(secret)
                }) {
            doThrow(failure).when(users).getById(ID);
            assertThatThrownBy(() -> service.login(request))
                    .isInstanceOf(LoginFailure.class)
                    .hasNoCause()
                    .hasMessageNotContaining(secret)
                    .extracting("code")
                    .isEqualTo("ACCOUNT_UNAVAILABLE");
        }
        verify(users, times(4)).getById(ID);
        verifyNoMoreInteractions(users);
        assertThat(output.getAll())
                .contains("operation=account.lookup", "event=failure")
                .doesNotContain(
                        PASSWORD,
                        "access-never-log",
                        "refresh-never-log",
                        "sb_publishable_private",
                        "jdbc:postgresql:");
    }

    @Test
    void expiredSessionAfterLookupIsNotReleased() {
        when(auth.login(request))
                .thenReturn(
                        new SupabaseAuthClient.VerifiedLogin(
                                ID,
                                EMAIL,
                                new SupabaseAuthClient.Session(
                                        "access-never-log",
                                        "refresh-never-log",
                                        "bearer",
                                        3600,
                                        1)));
        when(users.getById(ID)).thenReturn(account());
        assertThatThrownBy(() -> service.login(request))
                .isInstanceOf(LoginFailure.class)
                .extracting("code")
                .isEqualTo("AUTH_RESPONSE_INVALID");
        verify(users).getById(ID);
        verifyNoMoreInteractions(users);
    }

    @Test
    void eligibleConfirmedIdentityIsProvisionedOnceAndExistingProfileIsReused() {
        when(auth.login(request)).thenReturn(provisioningIdentity());
        when(users.getById(ID)).thenThrow(new AccountNotFoundException()).thenReturn(account());
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe")).thenReturn(account());
        var enabled =
                new LoginService(auth, users, java.time.Instant.parse("2026-11-28T00:00:00Z"));
        assertThat(enabled.login(request).user().id()).isEqualTo(ID);
        assertThat(enabled.login(request).user().id()).isEqualTo(ID);
        verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
    }

    @Test
    void signupCodeProvisionsAndReleasesSessionWithoutPasswordLogin() {
        var verification = new EmailVerificationRequest(EMAIL, "123456");
        when(auth.verifySignupSession(verification)).thenReturn(provisioningIdentity());
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe")).thenReturn(account());
        var enabled =
                new LoginService(auth, users, java.time.Instant.parse("2026-11-28T00:00:00Z"));

        var result = enabled.completeSignup(verification).orElseThrow();

        assertThat(result.user().id()).isEqualTo(ID);
        assertThat(result.session()).isEqualTo(provisioningIdentity().session());
        var order = inOrder(auth, users);
        order.verify(auth).verifySignupSession(verification);
        order.verify(users).getById(ID);
        order.verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
        verifyNoMoreInteractions(auth, users);
    }

    @Test
    void acceptedSignupCodeWithUnavailableProfileRevokesOnlyItsSession() {
        var verification = new EmailVerificationRequest(EMAIL, "123456");
        var identity = provisioningIdentity();
        when(auth.verifySignupSession(verification)).thenReturn(identity);
        when(users.getById(ID)).thenThrow(new DataAccessResourceFailureException("private"));
        var enabled =
                new LoginService(auth, users, java.time.Instant.parse("2026-11-28T00:00:00Z"));

        assertThat(enabled.completeSignup(verification)).isEmpty();
        verify(auth).revokeVerificationSession(identity.session());
        verify(users, never()).createStandardAccount(any(), any(), any(), any());
    }

    @Test
    void signupCodeOutsideRolloutOnlyConfirmsEmail() {
        var verification = new EmailVerificationRequest(EMAIL, "123456");
        var identity = provisioningIdentity();
        when(auth.verifySignupSession(verification)).thenReturn(identity);

        assertThat(service.completeSignup(verification)).isEmpty();
        verify(auth).revokeVerificationSession(identity.session());
        verifyNoInteractions(users);
    }

    @Test
    void historicalUnsupportedOrInvalidMetadataCannotProvision() {
        var valid = provisioningIdentity();
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        var enabled =
                new LoginService(auth, users, java.time.Instant.parse("2026-11-28T00:00:00Z"));
        for (var identity :
                new SupabaseAuthClient.VerifiedLogin[] {
                    new SupabaseAuthClient.VerifiedLogin(
                            ID,
                            EMAIL,
                            valid.session(),
                            java.time.Instant.EPOCH,
                            true,
                            "Jane",
                            "Doe"),
                    new SupabaseAuthClient.VerifiedLogin(
                            ID, EMAIL, valid.session(), null, true, "Jane", "Doe"),
                    new SupabaseAuthClient.VerifiedLogin(
                            ID, EMAIL, valid.session(), valid.createdAt(), false, "Jane", "Doe"),
                    new SupabaseAuthClient.VerifiedLogin(
                            ID, EMAIL, valid.session(), valid.createdAt(), true, null, "Doe"),
                    new SupabaseAuthClient.VerifiedLogin(
                            ID, EMAIL, valid.session(), valid.createdAt(), true, " ", "Doe"),
                    new SupabaseAuthClient.VerifiedLogin(
                            ID,
                            EMAIL,
                            valid.session(),
                            valid.createdAt(),
                            true,
                            "x".repeat(101),
                            "Doe"),
                    new SupabaseAuthClient.VerifiedLogin(
                            ID, EMAIL, valid.session(), valid.createdAt(), true, "bad\u0000", "Doe")
                }) {
            when(auth.login(request)).thenReturn(identity);
            assertThatThrownBy(() -> enabled.login(request))
                    .isInstanceOf(LoginFailure.class)
                    .extracting("code")
                    .isEqualTo("ACCOUNT_PROVISIONING_REQUIRED");
        }
        verify(users, never()).createStandardAccount(any(), any(), any(), any());
    }

    @Test
    void existingOwnerAndAdminRetainTheirProfileAndPrivileges() {
        authenticated();
        var existing = account();
        when(existing.getFirstName()).thenReturn("Edited name");
        when(users.getById(ID)).thenReturn(existing);
        for (var role : edu.gatech.sip6321.account.OrganizationRole.values()) {
            when(existing.getOrganizationRole()).thenReturn(role);
            assertThat(service.login(request).user().firstName()).isEqualTo("Edited name");
            assertThat(existing.getOrganizationRole()).isEqualTo(role);
        }
        verify(users, never()).createStandardAccount(any(), any(), any(), any());
    }

    @Test
    void conflictingCanonicalEmailFailsClosed() {
        authenticated();
        var existing = account();
        when(existing.getEmail()).thenReturn("other@example.test");
        when(users.getById(ID)).thenReturn(existing);
        assertThatThrownBy(() -> service.login(request))
                .isInstanceOf(LoginFailure.class)
                .extracting("code")
                .isEqualTo("ACCOUNT_PROVISIONING_REQUIRED");
        verify(users, never()).createStandardAccount(any(), any(), any(), any());
    }
}
