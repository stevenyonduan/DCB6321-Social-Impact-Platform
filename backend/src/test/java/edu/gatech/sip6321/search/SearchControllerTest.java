package edu.gatech.sip6321.search;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.account.*;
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
        controllers = SearchController.class,
        properties = {"SIP_AUTH_ENABLED=true", "SIP_CORS_ALLOWED_ORIGINS=http://localhost:5173"})
@Import({
    SearchService.class,
    OrganizationAuthorization.class,
    ProfileService.class,
    SearchExceptionHandler.class,
    SearchRequestFilter.class
})
class SearchControllerTest {
    static final UUID USER = UUID.randomUUID();
    @Autowired MockMvc mvc;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean UserService users;
    @MockitoBean SearchRepository repository;
    @MockitoBean Clock clock;

    @BeforeEach
    void setup() {
        when(auth.verifyAccessToken("member")).thenReturn(USER);
        var user = mock(User.class);
        when(user.getId()).thenReturn(USER);
        when(user.getRole()).thenReturn(UserRole.STANDARD);
        when(users.getById(USER)).thenReturn(user);
        when(clock.instant()).thenReturn(Instant.parse("2027-01-01T00:00:00Z"));
        when(repository.people(any(), any())).thenReturn(new SliceImpl<>(List.of()));
        when(repository.organizations(any(), any())).thenReturn(new SliceImpl<>(List.of()));
        when(repository.opportunities(any(), any(), any())).thenReturn(new SliceImpl<>(List.of()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"people", "organizations", "opportunities"})
    void routesAndDefaults(String type) throws Exception {
        mvc.perform(
                        get("/api/search/" + type)
                                .param("q", " PARK cleanup ")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(
                        content().json("{\"items\":[],\"page\":0,\"size\":20,\"hasNext\":false}"));
    }

    @Test
    void explicitPaginationAndPrivateFieldAllowlist() throws Exception {
        when(repository.people(any(), any()))
                .thenReturn(
                        new SliceImpl<>(
                                List.of(
                                        new MemberProfileResponse(
                                                USER, "First", "Last", null, "private-ref"))));
        mvc.perform(
                        get("/api/search/people")
                                .param("q", "FIRST")
                                .param("page", "2")
                                .param("size", "1")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.page").value(2))
                .andExpect(jsonPath("$.items[0].firstName").value("First"))
                .andExpect(jsonPath("$.items[0].email").doesNotExist())
                .andExpect(jsonPath("$.items[0].role").doesNotExist());
        verify(repository).people("first", PageRequest.of(2, 1));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "q=",
                "q=%20",
                "q=a&page=-1",
                "q=a&page=10001",
                "q=a&page=x",
                "q=a&size=0",
                "q=a&size=101",
                "q=a&page=2147483648",
                "q=a&q=b",
                "q=a&page=1&page=1",
                "q=a&size=1&size=2"
            })
    void invalidRequests(String query) throws Exception {
        mvc.perform(
                        get(java.net.URI.create("/api/search/people?" + query))
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(header().string("Cache-Control", "no-store"));
        verifyNoInteractions(repository);
    }

    @Test
    void missingMalformedDuplicateExpiredAndInvalidAuth() throws Exception {
        mvc.perform(get("/api/search/people").param("q", "a"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer"));
        for (String value : List.of("Basic abc", "Bearer invalid", "Bearer expired")) {
            doThrow(ProfileFailure.unauthorized()).when(auth).verifyAccessToken("invalid");
            doThrow(ProfileFailure.unauthorized()).when(auth).verifyAccessToken("expired");
            mvc.perform(get("/api/search/people").param("q", "a").header("Authorization", value))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(
                        get("/api/search/people")
                                .param("q", "a")
                                .header("Authorization", "Bearer member", "Bearer member"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(repository);
    }

    @Test
    void provisioningAndProviderFailuresRemainUnchanged() throws Exception {
        when(users.getById(USER)).thenThrow(new AccountNotFoundException());
        mvc.perform(
                        get("/api/search/people")
                                .param("q", "a")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("ACCOUNT_PROVISIONING_REQUIRED"));
        verifyNoInteractions(repository);
    }

    @Test
    void sanitizesDatabaseAndUnexpectedErrors() throws Exception {
        when(repository.people(any(), any()))
                .thenThrow(new DataAccessResourceFailureException("secret SQL"));
        var result =
                mvc.perform(
                                get("/api/search/people")
                                        .param("q", "a")
                                        .header("Authorization", "Bearer member"))
                        .andExpect(status().isServiceUnavailable())
                        .andExpect(jsonPath("$.code").value("SEARCH_UNAVAILABLE"))
                        .andReturn();
        assertThat(result.getResponse().getContentAsString()).doesNotContain("secret SQL");
        doThrow(new IllegalStateException("private")).when(repository).people(any(), any());
        mvc.perform(
                        get("/api/search/people")
                                .param("q", "a")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({
        "429,AUTH_RATE_LIMITED",
        "502,AUTH_RESPONSE_INVALID",
        "503,AUTH_UNAVAILABLE",
        "503,ACCOUNT_UNAVAILABLE"
    })
    void preservesExistingProfileFailures(int statusCode, String code) throws Exception {
        var failure = mock(ProfileFailure.class);
        when(failure.status()).thenReturn(statusCode);
        when(failure.code()).thenReturn(code);
        when(failure.getMessage()).thenReturn("Fixed upstream message.");
        doThrow(failure).when(auth).verifyAccessToken("member");
        mvc.perform(
                        get("/api/search/people")
                                .param("q", "a")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().is(statusCode))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(header().string("Cache-Control", "no-store"));
        verifyNoInteractions(repository);
    }

    @Test
    void methodAndCors() throws Exception {
        mvc.perform(post("/api/search/people"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.code").value("METHOD_NOT_ALLOWED"))
                .andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(
                        options("/api/search/people")
                                .header("Origin", "http://localhost:5173")
                                .header("Access-Control-Request-Method", "GET")
                                .header("Access-Control-Request-Headers", "Authorization"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
    }
}
