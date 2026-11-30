package edu.gatech.sip6321.search;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.organization.OrganizationAuthorization;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.*;

class SearchServiceTest {
    final OrganizationAuthorization authorization = mock(OrganizationAuthorization.class);
    final SearchRepository repository = mock(SearchRepository.class);
    final SearchService service =
            new SearchService(
                    authorization,
                    repository,
                    Clock.fixed(Instant.parse("2027-01-01T00:00:00.123456789Z"), ZoneOffset.UTC));
    final List<String> headers = List.of("Bearer member");
    final SearchQuery query = new SearchQuery("park", 2, 1);

    @Test
    void selectsOnlyRequestedRepositoryAndUsesMicrosecondCutoff() {
        when(repository.opportunities(any(), any(), any()))
                .thenReturn(new SliceImpl<>(List.of(), PageRequest.of(2, 1), false));
        assertThat(service.opportunities(headers, query))
                .isEqualTo(new SearchPage<>(List.of(), 2, 1, false));
        verify(authorization).account(headers);
        verify(repository)
                .opportunities(
                        "park", Instant.parse("2027-01-01T00:00:00.123456Z"), PageRequest.of(2, 1));
        verifyNoMoreInteractions(repository);
    }

    @Test
    void preservesSliceAndSelectsPeople() {
        var member = new MemberProfileResponse(UUID.randomUUID(), "Park", "Member", null, null);
        when(repository.people("park", PageRequest.of(2, 1)))
                .thenReturn(new SliceImpl<>(List.of(member), PageRequest.of(2, 1), true));
        assertThat(service.people(headers, query).items()).containsExactly(member);
        assertThat(service.people(headers, query).hasNext()).isTrue();
        verify(repository, times(2)).people("park", PageRequest.of(2, 1));
        verifyNoMoreInteractions(repository);
    }

    @Test
    void selectsOrganizations() {
        when(repository.organizations(any(), any())).thenReturn(new SliceImpl<>(List.of()));
        assertThat(service.organizations(headers, query).items()).isEmpty();
        verify(repository).organizations("park", PageRequest.of(2, 1));
        verifyNoMoreInteractions(repository);
    }

    @Test
    void authenticationFailurePreventsAllSearches() {
        when(authorization.account(headers)).thenThrow(ProfileFailure.unauthorized());
        assertThatThrownBy(() -> service.people(headers, query)).isInstanceOf(ProfileFailure.class);
        assertThatThrownBy(() -> service.organizations(headers, query))
                .isInstanceOf(ProfileFailure.class);
        assertThatThrownBy(() -> service.opportunities(headers, query))
                .isInstanceOf(ProfileFailure.class);
        verifyNoInteractions(repository);
    }
}
