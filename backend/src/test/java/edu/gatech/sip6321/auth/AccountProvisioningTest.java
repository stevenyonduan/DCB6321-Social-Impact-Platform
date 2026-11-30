package edu.gatech.sip6321.auth;

import static edu.gatech.sip6321.auth.SignupFixtures.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.account.AccountNotFoundException;
import edu.gatech.sip6321.account.DuplicateAccountException;
import edu.gatech.sip6321.account.UserRole;
import edu.gatech.sip6321.account.UserService;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.TransientDataAccessResourceException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;

class AccountProvisioningTest {
    private final UserService users = mock(UserService.class);
    private final AccountProvisioning service = new AccountProvisioning(users);

    private void ready() {

        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe")).thenReturn(account());
    }

    @Test
    void createsStandardAccountUsingValidatedIdentity() {
        ready();
        var result = service.create(provisioningIdentity());
        assertThat(result.getId()).isEqualTo(ID);
        assertThat(result.getRole()).isEqualTo(UserRole.STANDARD);
        var order = inOrder(users);

        order.verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
        verifyNoMoreInteractions(users);
    }

    @Test
    void transientFailureRetriesOnceWithSameTrustedIdentity() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new TransientDataAccessResourceException("sensitive"))
                .thenReturn(account());
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        assertThat(service.create(provisioningIdentity()).getId()).isEqualTo(ID);
        verify(users, times(2)).createStandardAccount(ID, EMAIL, "Jane", "Doe");
    }

    @Test
    void uncertainCommitReadsExistingAccountWithoutInsertingAgainOrOverwriting() {
        ready();
        var existing = account();
        when(existing.getFirstName()).thenReturn("Original");
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new TransactionSystemException("uncertain sensitive commit"));
        when(users.getById(ID)).thenReturn(existing);
        assertThat(service.create(provisioningIdentity()).getFirstName()).isEqualTo("Original");
        verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
    }

    @Test
    void persistentConnectionFailureHasBoundedRetryAndNoTokensOrCause() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new CannotCreateTransactionException("secret driver details"));
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        assertThatThrownBy(() -> service.create(provisioningIdentity()))
                .isInstanceOf(LoginFailure.class)
                .hasNoCause()
                .hasMessageNotContaining("secret")
                .extracting("code")
                .isEqualTo("ACCOUNT_UNAVAILABLE");
        verify(users, times(2)).createStandardAccount(ID, EMAIL, "Jane", "Doe");
    }

    @Test
    void failureDuringReconciliationReadDoesNotLoop() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new DataAccessResourceFailureException("sensitive"));
        when(users.getById(ID)).thenThrow(new DataAccessResourceFailureException("sensitive"));
        assertThatThrownBy(() -> service.create(provisioningIdentity()))
                .isInstanceOf(LoginFailure.class)
                .extracting("status")
                .isEqualTo(503);
        verify(users).getById(ID);
        verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
    }

    @Test
    void nonTransientIntegrityFailureIsNotRetried() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new DataIntegrityViolationException("sensitive FK details"));
        assertThatThrownBy(() -> service.create(provisioningIdentity()))
                .isInstanceOf(LoginFailure.class)
                .hasNoCause()
                .extracting("status")
                .isEqualTo(503);
        verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
        verify(users, never()).getById(any());
    }

    @Test
    void duplicateRaceRecoversTheSameCanonicalIdentity() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new DuplicateAccountException());
        when(users.getById(ID)).thenReturn(account());
        assertThat(service.create(provisioningIdentity()).getId()).isEqualTo(ID);
        verify(users).createStandardAccount(ID, EMAIL, "Jane", "Doe");
    }

    @Test
    void emailConflictWithAnotherIdentityCannotRecover() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new DuplicateAccountException());
        when(users.getById(ID)).thenThrow(new AccountNotFoundException());
        assertThatThrownBy(() -> service.create(provisioningIdentity()))
                .isInstanceOf(LoginFailure.class)
                .extracting("status")
                .isEqualTo(503);
        verify(users, never()).getByEmail(any());
    }

    @Test
    void recoveredAccountWithDifferentEmailIsNotAccepted() {
        ready();
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new DuplicateAccountException());
        var existing = account();
        when(users.getById(ID)).thenReturn(existing);
        when(existing.getEmail()).thenReturn("other@example.test");
        assertThatThrownBy(() -> service.create(provisioningIdentity()))
                .isInstanceOf(LoginFailure.class)
                .extracting("status")
                .isEqualTo(503);
    }

    @Test
    void sensitiveObjectsHaveRedactedStringRepresentations() {
        assertThat(
                        REQUEST.toString()
                                + identity()
                                + identity().session()
                                + SignupResponse.of(account(), identity().session()))
                .doesNotContain(PASSWORD, "access-never-log", "refresh-never-log", EMAIL);
    }

    @Test
    void concurrentExistingAccountRetainsItsPrivilegesAndProfile() {
        ready();
        var existing = account();
        when(existing.getRole()).thenReturn(UserRole.ADMIN);
        when(existing.getFirstName()).thenReturn("Original");
        when(users.createStandardAccount(ID, EMAIL, "Jane", "Doe"))
                .thenThrow(new DuplicateAccountException());
        when(users.getById(ID)).thenReturn(existing);
        var recovered = service.create(provisioningIdentity());
        assertThat(recovered.getRole()).isEqualTo(UserRole.ADMIN);
        assertThat(recovered.getFirstName()).isEqualTo("Original");
    }
}
