package edu.gatech.sip6321.account.follows;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.account.*;
import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.organization.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

class FollowServiceTest {
    static final UUID VIEWER = UUID.randomUUID(), TARGET = UUID.randomUUID();
    static final List<String> HEADERS = List.of("Bearer test-access");
    ProfileService profiles = mock(ProfileService.class);
    UserRepository users = mock(UserRepository.class);
    OrganizationRepository organizations = mock(OrganizationRepository.class);
    FollowRepository rows = mock(FollowRepository.class);
    FollowService service = new FollowService(profiles, users, organizations, rows);

    @BeforeEach
    void setup() {
        var account = mock(ProfileResponse.class);
        when(account.id()).thenReturn(VIEWER);
        when(profiles.me(HEADERS)).thenReturn(account);
        when(users.existsById(any())).thenReturn(true);
        when(organizations.existsById(any())).thenReturn(true);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void repeatsIgnoreAffectedRowCountAndUseOnlyVerifiedViewer(FollowRepository.Scope scope) {
        when(rows.insertIfAbsent(scope, VIEWER, TARGET)).thenReturn(1, 0);
        when(rows.delete(scope, VIEWER, TARGET)).thenReturn(1, 0);
        for (int i = 0; i < 2; i++) {
            service.follow(HEADERS, TARGET.toString(), scope);
            service.unfollow(HEADERS, TARGET.toString(), scope);
        }
        when(rows.exists(scope, VIEWER, TARGET)).thenReturn(true, false);
        assertThat(service.status(HEADERS, TARGET.toString(), scope))
                .isEqualTo(new FollowStatusResponse(TARGET, true));
        assertThat(service.status(HEADERS, TARGET.toString(), scope).following()).isFalse();
        verify(rows, times(2)).insertIfAbsent(scope, VIEWER, TARGET);
        verify(rows, times(2)).delete(scope, VIEWER, TARGET);
        verify(profiles, times(6)).me(HEADERS);
    }

    @Test
    void selfFollowRejectedButSelfStatusAndUnfollowAreSafe() {
        assertThatThrownBy(
                        () ->
                                service.follow(
                                        HEADERS, VIEWER.toString(), FollowRepository.Scope.USER))
                .isInstanceOfSatisfying(
                        FollowFailure.class,
                        e -> assertThat(e.code()).isEqualTo("SELF_FOLLOW_NOT_ALLOWED"));
        verifyNoInteractions(rows);
        assertThat(
                        service.status(HEADERS, VIEWER.toString(), FollowRepository.Scope.USER)
                                .following())
                .isFalse();
        service.unfollow(HEADERS, VIEWER.toString(), FollowRepository.Scope.USER);
        verify(rows).delete(FollowRepository.Scope.USER, VIEWER, VIEWER);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void authenticationPrecedesTargetValidationAndLookup(FollowRepository.Scope scope) {
        when(profiles.me(HEADERS)).thenThrow(ProfileFailure.unauthorized());
        assertThatThrownBy(() -> service.follow(HEADERS, "bad", scope))
                .isInstanceOf(ProfileFailure.class);
        assertThatThrownBy(() -> service.unfollow(HEADERS, "bad", scope))
                .isInstanceOf(ProfileFailure.class);
        assertThatThrownBy(() -> service.status(HEADERS, "bad", scope))
                .isInstanceOf(ProfileFailure.class);
        verifyNoInteractions(users, organizations, rows);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void missingTargetsAndNoncanonicalUuidsNeverTouchRelationships(FollowRepository.Scope scope) {
        for (String id : List.of("bad", "1-1-1-1-1", " " + TARGET)) {
            assertThatThrownBy(() -> service.follow(HEADERS, id, scope))
                    .isInstanceOf(FollowFailure.class);
            assertThatThrownBy(() -> service.unfollow(HEADERS, id, scope))
                    .isInstanceOf(FollowFailure.class);
            assertThatThrownBy(() -> service.status(HEADERS, id, scope))
                    .isInstanceOf(FollowFailure.class);
        }
        when(users.existsById(TARGET)).thenReturn(false);
        when(organizations.existsById(TARGET)).thenReturn(false);
        Class<? extends RuntimeException> failure =
                scope == FollowRepository.Scope.USER
                        ? ProfileFailure.class
                        : OrganizationFailure.class;
        assertThatThrownBy(() -> service.follow(HEADERS, TARGET.toString(), scope))
                .isInstanceOf(failure);
        assertThatThrownBy(() -> service.unfollow(HEADERS, TARGET.toString(), scope))
                .isInstanceOf(failure);
        assertThatThrownBy(() -> service.status(HEADERS, TARGET.toString(), scope))
                .isInstanceOf(failure);
        verifyNoInteractions(rows);
    }
}
