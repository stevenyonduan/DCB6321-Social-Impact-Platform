package edu.gatech.sip6321.auth;

import static edu.gatech.sip6321.auth.SignupFixtures.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.Test;

class SignupServiceTest {
    @Test
    void pendingSignupOnlyCallsAuth() {
        var auth = mock(SupabaseAuthClient.class);
        when(auth.signup(REQUEST)).thenReturn(SignupPendingResponse.pending());
        assertThat(new SignupService(auth).signup(REQUEST).status())
                .isEqualTo("VERIFICATION_REQUIRED");
        verify(auth).signup(REQUEST);
        verifyNoMoreInteractions(auth);
    }

    @Test
    void failureHasNoDatabaseCompensation() {
        var auth = mock(SupabaseAuthClient.class);
        when(auth.signup(REQUEST)).thenThrow(SignupFailure.unavailable());
        assertThatThrownBy(() -> new SignupService(auth).signup(REQUEST))
                .isInstanceOf(SignupFailure.class);
        verify(auth).signup(REQUEST);
        verifyNoMoreInteractions(auth);
    }
}
