package edu.gatech.sip6321.opportunity;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.account.*;
import edu.gatech.sip6321.account.interests.*;
import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.organization.OrganizationAuthorization;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.data.domain.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(
        controllers = OpportunityDiscoveryController.class,
        properties = "SIP_AUTH_ENABLED=true")
@Import({
    OpportunityDiscoveryService.class,
    OrganizationAuthorization.class,
    ProfileService.class,
    OpportunityExceptionHandler.class
})
class OpportunityDiscoveryControllerTest {
    static final String ROUTE = "/api/opportunities";
    static final UUID USER = UUID.randomUUID();
    @Autowired MockMvc mvc;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean UserService users;
    @MockitoBean InterestRepository interests;
    @MockitoBean OpportunityListingRepository listings;
    @MockitoBean Clock clock;

    @BeforeEach
    void setup() {
        when(clock.instant()).thenReturn(OpportunityServiceTest.NOW);
        when(auth.verifyAccessToken("member")).thenReturn(USER);
        var user = mock(User.class);
        when(user.getId()).thenReturn(USER);
        when(user.getRole()).thenReturn(UserRole.STANDARD);
        when(users.getById(USER)).thenReturn(user);
        when(listings.upcoming(any(), any(), any(), any(), any(), any()))
                .thenReturn(new SliceImpl<>(List.of(), PageRequest.of(0, 20), false));
    }

    @Test
    void unassociatedVolunteerCanListWithDefaultsAndNoStore() throws Exception {
        mvc.perform(get(ROUTE).header("Authorization", "Bearer member"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(
                        content().json("{\"items\":[],\"page\":0,\"size\":20,\"hasNext\":false}"));
        verify(listings)
                .upcoming(
                        Instant.parse("2027-01-01T00:00:00.123456Z"),
                        null,
                        null,
                        Set.of(),
                        null,
                        PageRequest.of(0, 20));
    }

    @Test
    void forwardsAllQueryParametersTogether() throws Exception {
        var id = UUID.randomUUID();
        mvc.perform(
                        get(ROUTE)
                                .header("Authorization", "Bearer member")
                                .param("startDate", "2027-01-16")
                                .param("endDate", "2027-01-16")
                                .param("interestIds", id.toString())
                                .param("sort", "recommended")
                                .param("page", "1")
                                .param("size", "2"))
                .andExpect(status().isOk());
        verify(listings)
                .upcoming(
                        any(),
                        eq(Instant.parse("2027-01-16T00:00:00Z")),
                        eq(Instant.parse("2027-01-17T00:00:00Z")),
                        eq(Set.of(id)),
                        eq(USER),
                        eq(PageRequest.of(1, 2)));
    }

    @Test
    void rejectsMissingInvalidExpiredMalformedAndDuplicateTokens() throws Exception {
        mvc.perform(get(ROUTE))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer"));
        for (String token : List.of("invalid", "expired")) {
            when(auth.verifyAccessToken(token)).thenThrow(ProfileFailure.unauthorized());
            mvc.perform(get(ROUTE).header("Authorization", "Bearer " + token))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(get(ROUTE).header("Authorization", "Basic abc"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(ROUTE).header("Authorization", "Bearer member", "Bearer member"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(users, interests, listings);
    }

    @Test
    void requiresProvisionedAccount() throws Exception {
        when(users.getById(USER)).thenThrow(new AccountNotFoundException());
        mvc.perform(get(ROUTE).header("Authorization", "Bearer member"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("ACCOUNT_PROVISIONING_REQUIRED"));
        verifyNoInteractions(interests, listings);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "page=-1",
                "page=10001",
                "size=0",
                "size=101",
                "page=abc",
                "size=2147483648",
                "startDate=2027-02-29",
                "endDate=bad",
                "startDate=",
                "startDate=2027-02-01&endDate=2027-01-01",
                "interestIds=bad",
                "interestIds=",
                "sort=",
                "sort=popular"
            })
    void invalidQueriesReturnSafe400(String query) throws Exception {
        mvc.perform(get(ROUTE + "?" + query).header("Authorization", "Bearer member"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(listings);
    }

    @Test
    void unknownInterestsFollowCatalogErrorConvention() throws Exception {
        doThrow(new UnknownInterestException()).when(interests).requireKnownIds(any());
        mvc.perform(
                        get(ROUTE)
                                .header("Authorization", "Bearer member")
                                .param("interestIds", UUID.randomUUID().toString()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UNKNOWN_INTEREST"));
        verifyNoInteractions(listings);
    }

    @Test
    void sanitizesDatabaseFailuresAndUnsupportedMethods() throws Exception {
        when(listings.upcoming(any(), any(), any(), any(), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("private SQL and token"));
        var result =
                mvc.perform(get(ROUTE).header("Authorization", "Bearer member"))
                        .andExpect(status().isServiceUnavailable())
                        .andExpect(jsonPath("$.code").value("OPPORTUNITY_UNAVAILABLE"))
                        .andReturn();
        assertThat(result.getResponse().getContentAsString())
                .doesNotContain("private SQL", "token");
        mvc.perform(post(ROUTE))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Allow", "GET, HEAD, OPTIONS"))
                .andExpect(jsonPath("$.code").value("METHOD_NOT_ALLOWED"));
    }
}
