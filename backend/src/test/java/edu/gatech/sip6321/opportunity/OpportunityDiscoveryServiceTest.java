package edu.gatech.sip6321.opportunity;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.account.interests.InterestRepository;
import edu.gatech.sip6321.auth.ProfileFailure;
import edu.gatech.sip6321.organization.OrganizationAuthorization;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.domain.*;

class OpportunityDiscoveryServiceTest {
    final OrganizationAuthorization authorization = mock(OrganizationAuthorization.class);
    final InterestRepository interests = mock(InterestRepository.class);
    final OpportunityListingRepository listings = mock(OpportunityListingRepository.class);
    final Clock clock = spy(Clock.fixed(OpportunityServiceTest.NOW, ZoneOffset.UTC));
    final OpportunityDiscoveryService service =
            new OpportunityDiscoveryService(authorization, interests, listings, clock);
    final List<String> headers = List.of("Bearer member");

    @Test
    void directCallsAuthenticateBeforeReadingCatalogOrEvents() {
        when(authorization.account(headers)).thenThrow(ProfileFailure.unauthorized());
        assertThatThrownBy(() -> service.list(headers, null, null, null, null, 0, 20))
                .isInstanceOf(ProfileFailure.class);
        verifyNoInteractions(interests, listings, clock);
    }

    @Test
    void combinesInclusiveUtcDatesDeduplicatedInterestsAndOneStoredPrecisionCutoff() {
        var id = UUID.randomUUID();
        var cutoff = Instant.parse("2027-01-01T00:00:00.123456Z");
        var start = Instant.parse("2027-01-16T00:00:00Z");
        var end = Instant.parse("2027-01-18T00:00:00Z");
        var pageable = PageRequest.of(2, 3);
        when(listings.upcoming(cutoff, start, end, Set.of(id), null, pageable))
                .thenReturn(new SliceImpl<>(List.of(), pageable, false));
        var result = service.list(headers, "2027-01-16", "2027-01-17", id + "," + id, null, 2, 3);
        assertThat(result).isEqualTo(new OpportunityListingPage(List.of(), 2, 3, false));
        verify(authorization).account(headers);
        verify(interests).requireKnownIds(Set.of(id));
        verify(listings).upcoming(cutoff, start, end, Set.of(id), null, pageable);
        verify(clock).instant();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "2027-02-29",
                "2027-2-01",
                "2027-01-01T00:00:00Z",
                "",
                "0000-01-01",
                "+999999999-12-31"
            })
    void rejectsMalformedDatesOnEitherBound(String value) {
        assertInvalid(value, null, null, 0, 20);
        assertInvalid(null, value, null, 0, 20);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "bad",
                "1-1-1-1-1",
                "00000000-0000-0000-0000-000000000000,",
                ",00000000-0000-0000-0000-000000000000"
            })
    void rejectsMalformedInterestLists(String value) {
        assertInvalid(null, null, value, 0, 20);
    }

    @Test
    void rejectsReversedDatesAndOutOfRangePaginationBeforeSql() {
        assertInvalid("2027-02-01", "2027-01-31", null, 0, 20);
        assertInvalid(null, null, null, -1, 20);
        assertInvalid(null, null, null, 10001, 20);
        assertInvalid(null, null, null, 0, 0);
        assertInvalid(null, null, null, 0, 101);
    }

    private void assertInvalid(String start, String end, String ids, int page, int size) {
        assertThatThrownBy(() -> service.list(headers, start, end, ids, null, page, size))
                .isInstanceOf(OpportunityFailure.class)
                .extracting("code")
                .isEqualTo("INVALID_REQUEST");
        verifyNoInteractions(interests, listings, clock);
    }
}
