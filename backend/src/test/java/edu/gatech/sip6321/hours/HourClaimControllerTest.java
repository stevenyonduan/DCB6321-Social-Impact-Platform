package edu.gatech.sip6321.hours;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.account.*;
import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.organization.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.ObjectMapper;

@WebMvcTest(
        controllers = HourClaimController.class,
        properties = {
            "SIP_AUTH_ENABLED=true",
            "SIP_CORS_ALLOWED_ORIGINS=https://frontend.example.test"
        })
@Import({
    HourClaimService.class,
    OrganizationAuthorization.class,
    ProfileService.class,
    HourClaimExceptionHandler.class
})
class HourClaimControllerTest {
    static final String MINE = "/api/users/me/hours", QUEUE = "/api/organizations/me/hours";
    static final UUID USER = HourClaimServiceTest.USER,
            ORG = HourClaimServiceTest.ORG,
            ID = HourClaimServiceTest.ID;
    static final String DECISION = QUEUE + "/" + ID + "/decision";
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean UserService users;
    @MockitoBean HourClaimRepository rows;
    @MockitoBean Clock clock;
    User user;

    @BeforeEach
    void setup() {
        user = mock(User.class);
        when(auth.verifyAccessToken("test")).thenReturn(USER);
        doReturn(user).when(users).getById(USER);
        when(user.getId()).thenReturn(USER);
        when(user.getRole()).thenReturn(UserRole.STANDARD);
        when(user.getOrganizationId()).thenReturn(ORG);
        when(user.getOrganizationRole()).thenReturn(OrganizationRole.OWNER);
        when(clock.instant()).thenReturn(HourClaimServiceTest.NOW);
        var claim =
                HourClaimServiceTest.claim(
                        HourClaimServiceTest.VOLUNTEER,
                        HourClaimStatus.PENDING,
                        HourClaimServiceTest.NOW.minusSeconds(1));
        var row = new HourClaimRepository.Row(claim, "Volunteer", "Name");
        when(rows.insert(any(), any(), any())).thenReturn(claim);
        when(rows.lockClaim(ID, ORG)).thenReturn(row);
        when(rows.decide(any(), any(), any(), any(), any())).thenReturn(row);
        when(rows.list(any(), anyBoolean(), any(), anyInt(), anyInt())).thenReturn(List.of(row));
    }

    MockHttpServletRequestBuilder authorized(MockHttpServletRequestBuilder request) {
        return request.header("Authorization", "Bearer test");
    }

    String submit() {
        return SubmitHourClaimRequestTest.json("");
    }

    @Test
    void fourRoutesAndExactAllowlistedFields() throws Exception {
        var response =
                mvc.perform(
                                authorized(post(MINE))
                                        .contentType("application/json")
                                        .content(submit()))
                        .andExpect(status().isCreated())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(jsonPath("$.verifiedBy").isEmpty())
                        .andReturn();
        var keys =
                new HashSet<>(
                        json.readTree(response.getResponse().getContentAsString()).propertyNames());
        assertThat(keys)
                .containsExactlyInAnyOrder(
                        "id",
                        "volunteerId",
                        "organizationId",
                        "organizationName",
                        "eventId",
                        "eventTitle",
                        "workDate",
                        "hours",
                        "description",
                        "status",
                        "verifiedBy",
                        "submittedAt",
                        "decidedAt");
        mvc.perform(authorized(get(MINE)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].status").value("PENDING"));
        response =
                mvc.perform(authorized(get(QUEUE)))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.items[0].canReview").value(true))
                        .andReturn();
        keys.addAll(Set.of("volunteerFirstName", "volunteerLastName", "canReview"));
        assertThat(
                        json.readTree(response.getResponse().getContentAsString())
                                .get("items")
                                .get(0)
                                .propertyNames())
                .containsExactlyInAnyOrderElementsOf(keys);
        mvc.perform(
                        authorized(patch(DECISION))
                                .contentType("application/json")
                                .content("{\"status\":\"APPROVED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.volunteerFirstName").value("Volunteer"));
    }

    @Test
    void emptyPagesAndExplicitFilters() throws Exception {
        when(rows.list(any(), anyBoolean(), any(), anyInt(), anyInt())).thenReturn(List.of());
        mvc.perform(authorized(get(MINE + "?status=DENIED&page=2&size=5")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.hasNext").value(false));
        verify(rows).list(USER, false, HourClaimStatus.DENIED, 2, 5);
        mvc.perform(authorized(get(QUEUE + "?status=APPROVED"))).andExpect(status().isOk());
        verify(rows).list(ORG, true, HourClaimStatus.APPROVED, 0, 20);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "page=-1",
                "page=10001",
                "size=0",
                "size=101",
                "page=1&page=2",
                "status=DENIED&status=PENDING",
                "status=approved",
                "status=",
                "page=1.0",
                "page=999999999999999",
                "other=1"
            })
    void invalidQueries(String query) throws Exception {
        for (String path : List.of(MINE, QUEUE))
            mvc.perform(authorized(get(path + "?" + query)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    @Test
    void authenticationAcrossAllOperations() throws Exception {
        for (var request :
                List.of(
                        get(MINE),
                        get(QUEUE),
                        post(MINE).contentType("application/json").content(submit()),
                        patch(DECISION)
                                .contentType("application/json")
                                .content("{\"status\":\"DENIED\"}"))) {
            mvc.perform(request)
                    .andExpect(status().isUnauthorized())
                    .andExpect(header().string("WWW-Authenticate", "Bearer"))
                    .andExpect(header().string("Cache-Control", "no-store"));
        }
        mvc.perform(get(MINE).header("Authorization", "Bearer a", "Bearer b"))
                .andExpect(status().isUnauthorized());
        when(auth.verifyAccessToken("invalid")).thenThrow(ProfileFailure.unauthorized());
        mvc.perform(get(MINE).header("Authorization", "Bearer invalid"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void forbiddenAndScopedErrors() throws Exception {
        when(user.getOrganizationRole()).thenReturn(null);
        mvc.perform(authorized(get(QUEUE))).andExpect(status().isForbidden());
        mvc.perform(
                        authorized(patch(DECISION))
                                .contentType("application/json")
                                .content("{\"status\":\"DENIED\"}"))
                .andExpect(status().isForbidden());
        when(user.getOrganizationRole()).thenReturn(OrganizationRole.ADMIN);
        when(rows.lockClaim(ID, ORG)).thenThrow(HourClaimFailure.missing());
        mvc.perform(
                        authorized(patch(DECISION))
                                .contentType("application/json")
                                .content("{\"status\":\"DENIED\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("HOUR_CLAIM_NOT_FOUND"));
    }

    @Test
    void safeDatabaseFailure() throws Exception {
        when(rows.list(any(), anyBoolean(), any(), anyInt(), anyInt()))
                .thenThrow(new DataAccessResourceFailureException("secret SQL"));
        mvc.perform(authorized(get(MINE)))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("HOURS_UNAVAILABLE"))
                .andExpect(
                        content()
                                .string(
                                        org.hamcrest.Matchers.not(
                                                org.hamcrest.Matchers.containsString("secret"))));
    }

    @Test
    void provisioningSelfReviewAndTerminalErrorsArePreserved() throws Exception {
        when(users.getById(USER)).thenThrow(ProfileFailure.provisioning());
        mvc.perform(authorized(get(MINE)))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("ACCOUNT_PROVISIONING_REQUIRED"));
        doReturn(user).when(users).getById(USER);
        when(rows.lockClaim(ID, ORG))
                .thenReturn(
                        new HourClaimRepository.Row(
                                HourClaimServiceTest.claim(
                                        USER,
                                        HourClaimStatus.PENDING,
                                        HourClaimServiceTest.NOW.minusSeconds(1)),
                                "First",
                                "Last"));
        mvc.perform(
                        authorized(patch(DECISION))
                                .contentType("application/json")
                                .content("{\"status\":\"APPROVED\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("SELF_REVIEW_FORBIDDEN"));
        when(rows.lockClaim(ID, ORG))
                .thenReturn(
                        new HourClaimRepository.Row(
                                HourClaimServiceTest.claim(
                                        HourClaimServiceTest.VOLUNTEER,
                                        HourClaimStatus.DENIED,
                                        HourClaimServiceTest.NOW.minusSeconds(1)),
                                "First",
                                "Last"));
        mvc.perform(
                        authorized(patch(DECISION))
                                .contentType("application/json")
                                .content("{\"status\":\"APPROVED\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("HOUR_CLAIM_ALREADY_DECIDED"));
    }

    @Test
    void invalidMethodsMediaBodiesAndIds() throws Exception {
        mvc.perform(authorized(delete(MINE))).andExpect(status().isMethodNotAllowed());
        mvc.perform(authorized(post(QUEUE))).andExpect(status().isMethodNotAllowed());
        mvc.perform(authorized(post(MINE)).contentType("text/plain").content(submit()))
                .andExpect(status().isUnsupportedMediaType());
        mvc.perform(
                        authorized(post(MINE))
                                .contentType("application/json")
                                .content(submit().replace("3.50", "3.501")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_HOURS"));
        mvc.perform(
                        authorized(post(MINE))
                                .contentType("application/json")
                                .content(SubmitHourClaimRequestTest.json(",\"hours\":1")))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        authorized(patch(QUEUE + "/1-1-1-1-1/decision"))
                                .contentType("application/json")
                                .content("{\"status\":\"DENIED\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void corsPreserved() throws Exception {
        mvc.perform(
                        options(DECISION)
                                .header("Origin", "https://frontend.example.test")
                                .header("Access-Control-Request-Method", "PATCH")
                                .header(
                                        "Access-Control-Request-Headers",
                                        "authorization,content-type"))
                .andExpect(status().isOk())
                .andExpect(
                        header().string(
                                        "Access-Control-Allow-Origin",
                                        "https://frontend.example.test"));
    }
}
