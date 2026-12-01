package edu.gatech.sip6321.hours;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.account.*;
import edu.gatech.sip6321.auth.ProfileResponse;
import edu.gatech.sip6321.organization.*;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class HourClaimServiceTest {
    static final UUID USER = UUID.randomUUID(),
            ORG = UUID.randomUUID(),
            ID = UUID.randomUUID(),
            EVENT = UUID.randomUUID(),
            VOLUNTEER = UUID.randomUUID();
    static final Instant NOW = Instant.parse("2026-11-30T00:00:00.123456789Z");
    OrganizationAuthorization auth = mock(OrganizationAuthorization.class);
    HourClaimRepository rows = mock(HourClaimRepository.class);
    Clock clock = Clock.fixed(NOW, ZoneOffset.ofHours(-8));
    HourClaimService service = new HourClaimService(auth, rows, clock);

    static ProfileResponse profile(UUID user) {
        return new ProfileResponse(
                user,
                "private@example.test",
                UserRole.STANDARD,
                "First",
                "Last",
                null,
                null,
                ORG,
                OrganizationRole.OWNER,
                NOW);
    }

    static HourClaimResponse claim(UUID volunteer, HourClaimStatus status, Instant submitted) {
        return new HourClaimResponse(
                ID,
                volunteer,
                ORG,
                "Org",
                null,
                null,
                LocalDate.of(2026, 11, 29),
                BigDecimal.ONE,
                "Evidence",
                status,
                null,
                submitted,
                null);
    }

    SubmitHourClaimRequest request(UUID event, LocalDate date) {
        return new SubmitHourClaimRequest(ORG, event, date, BigDecimal.ONE, " Evidence ");
    }

    @BeforeEach
    void setup() {
        when(auth.account(any())).thenReturn(profile(USER));
        when(auth.manager(any())).thenReturn(profile(USER));
        when(rows.list(any(), anyBoolean(), any(), anyInt(), anyInt())).thenReturn(List.of());
    }

    @Test
    void standaloneUsesVerifiedIdentityAndMicroseconds() {
        var request = request(null, LocalDate.of(2026, 11, 30));
        service.submit(List.of("Bearer test"), request);
        verify(rows).insert(USER, request, Instant.parse("2026-11-30T00:00:00.123456Z"));
        verify(rows, never()).lockEvent(any());
    }

    @Test
    void futureDateRejectedWithoutWrites() {
        assertThatThrownBy(
                        () -> service.submit(List.of(), request(null, LocalDate.of(2026, 12, 1))))
                .isInstanceOf(HourClaimFailure.class);
        verifyNoInteractions(rows);
    }

    @Test
    void completedEventIncludesStartDateExcludesMidnightEndDate() {
        when(rows.lockEvent(EVENT))
                .thenReturn(
                        new HourClaimRepository.EventWindow(
                                ORG,
                                Instant.parse("2026-11-28T22:00:00Z"),
                                Instant.parse("2026-11-30T00:00:00Z")));
        service.submit(List.of(), request(EVENT, LocalDate.of(2026, 11, 28)));
        service.submit(List.of(), request(EVENT, LocalDate.of(2026, 11, 29)));
        assertThatThrownBy(
                        () -> service.submit(List.of(), request(EVENT, LocalDate.of(2026, 11, 30))))
                .isInstanceOf(HourClaimFailure.class);
    }

    @Test
    void mismatchOngoingFutureAndUncoveredEventsRejected() {
        for (var window :
                List.of(
                        new HourClaimRepository.EventWindow(
                                UUID.randomUUID(), NOW.minusSeconds(100), NOW),
                        new HourClaimRepository.EventWindow(
                                ORG, NOW.minusSeconds(100), NOW.plusSeconds(1)),
                        new HourClaimRepository.EventWindow(
                                ORG, NOW.plusSeconds(1), NOW.plusSeconds(100)),
                        new HourClaimRepository.EventWindow(
                                ORG, NOW.minusSeconds(300000), NOW.minusSeconds(200000)))) {
            when(rows.lockEvent(EVENT)).thenReturn(window);
            assertThatThrownBy(
                            () ->
                                    service.submit(
                                            List.of(), request(EVENT, LocalDate.of(2026, 11, 30))))
                    .isInstanceOf(HourClaimFailure.class);
        }
        verify(rows, never()).insert(any(), any(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"APPROVED", "DENIED"})
    void decisionsLockAuthorityBeforeClaimAndUseConditionalUpdate(String status) {
        var claim = claim(VOLUNTEER, HourClaimStatus.PENDING, NOW.minusSeconds(1));
        var row = new HourClaimRepository.Row(claim, "First", "Last");
        when(rows.lockClaim(ID, ORG)).thenReturn(row);
        when(rows.decide(any(), any(), any(), any(), any())).thenReturn(row);
        service.decide(List.of(), ID, new ReviewHourClaimRequest(HourClaimStatus.valueOf(status)));
        var order = inOrder(rows);
        order.verify(rows).lockManager(USER, ORG);
        order.verify(rows).lockClaim(ID, ORG);
        order.verify(rows)
                .decide(
                        ID,
                        ORG,
                        USER,
                        HourClaimStatus.valueOf(status),
                        Instant.parse("2026-11-30T00:00:00.123456Z"));
    }

    @Test
    void selfTerminalAndBackwardsClockNeverUpdate() {
        for (var claim :
                List.of(
                        claim(USER, HourClaimStatus.PENDING, NOW.minusSeconds(1)),
                        claim(VOLUNTEER, HourClaimStatus.APPROVED, NOW.minusSeconds(1)),
                        claim(VOLUNTEER, HourClaimStatus.PENDING, NOW.plusSeconds(1)))) {
            when(rows.lockClaim(ID, ORG))
                    .thenReturn(new HourClaimRepository.Row(claim, "First", "Last"));
            assertThatThrownBy(
                            () ->
                                    service.decide(
                                            List.of(),
                                            ID,
                                            new ReviewHourClaimRequest(HourClaimStatus.APPROVED)))
                    .isInstanceOf(HourClaimFailure.class);
        }
        verify(rows, never()).decide(any(), any(), any(), any(), any());
    }

    @Test
    void revokedAuthorityBlocksQueueAndDecision() {
        doThrow(OrganizationFailure.forbidden()).when(rows).lockManager(USER, ORG);
        assertThatThrownBy(() -> service.queue(List.of(), null, 0, 20))
                .isInstanceOf(OrganizationFailure.class);
        assertThatThrownBy(
                        () ->
                                service.decide(
                                        List.of(),
                                        ID,
                                        new ReviewHourClaimRequest(HourClaimStatus.DENIED)))
                .isInstanceOf(OrganizationFailure.class);
        verify(rows, never()).lockClaim(any(), any());
    }

    @Test
    void scopedListsAndSlice() {
        var own =
                new HourClaimRepository.Row(
                        claim(USER, HourClaimStatus.PENDING, NOW), "First", "Last");
        when(rows.list(USER, false, null, 0, 1)).thenReturn(List.of(own, own));
        assertThat(service.mine(List.of(), null, 0, 1).hasNext()).isTrue();
        assertThat(service.mine(List.of(), null, 0, 1).items()).hasSize(1);
        when(rows.list(ORG, true, HourClaimStatus.PENDING, 0, 20)).thenReturn(List.of(own));
        assertThat(service.queue(List.of(), null, 0, 20).items().getFirst().canReview()).isFalse();
        service.mine(List.of(), HourClaimStatus.DENIED, 2, 10);
        verify(rows).list(USER, false, HourClaimStatus.DENIED, 2, 10);
    }

    @Test
    void invalidPagination() {
        for (int[] pair :
                List.of(
                        new int[] {-1, 20},
                        new int[] {10001, 20},
                        new int[] {0, 0},
                        new int[] {0, 101})) {
            assertThatThrownBy(() -> service.mine(List.of(), null, pair[0], pair[1]))
                    .isInstanceOf(HourClaimFailure.class);
            assertThatThrownBy(() -> service.queue(List.of(), null, pair[0], pair[1]))
                    .isInstanceOf(HourClaimFailure.class);
        }
    }
}
