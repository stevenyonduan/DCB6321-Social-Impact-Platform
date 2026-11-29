package edu.gatech.sip6321.account.follows;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.account.*;
import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.organization.OrganizationRepository;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.TransactionSystemException;

@WebMvcTest(
        controllers = FollowController.class,
        properties = {
            "SIP_AUTH_ENABLED=true",
            "SIP_CORS_ALLOWED_ORIGINS=https://frontend.example.test"
        })
@Import({
    FollowService.class,
    ProfileService.class,
    FollowExceptionHandler.class,
    FollowRequestFilter.class
})
class FollowControllerTest {
    static final UUID VIEWER = FollowServiceTest.VIEWER, TARGET = FollowServiceTest.TARGET;
    @Autowired MockMvc mvc;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean UserService accounts;
    @MockitoBean UserRepository users;
    @MockitoBean OrganizationRepository organizations;
    @MockitoBean FollowRepository rows;

    @BeforeEach
    void setup() {
        var user = mock(User.class);
        when(user.getId()).thenReturn(VIEWER);
        when(user.getRole()).thenReturn(UserRole.STANDARD);
        when(auth.verifyAccessToken("test-access")).thenReturn(VIEWER);
        when(accounts.getById(VIEWER)).thenReturn(user);
        when(users.existsById(any())).thenReturn(true);
        when(organizations.existsById(any())).thenReturn(true);
    }

    static String route(FollowRepository.Scope scope, String id) {
        return "/api/"
                + (scope == FollowRepository.Scope.USER ? "users/" : "organizations/")
                + id
                + "/follow";
    }

    MockHttpServletRequestBuilder authorized(MockHttpServletRequestBuilder request) {
        return request.header("Authorization", "Bearer test-access");
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void allRoutesRequireSingleValidBearerAndProvisionedAccount(FollowRepository.Scope scope)
            throws Exception {
        String route = route(scope, TARGET.toString());
        for (String token : List.of("", "invalid", "expired")) {
            if (!token.isEmpty())
                when(auth.verifyAccessToken(token)).thenThrow(ProfileFailure.unauthorized());
            for (var request : List.of(put(route), delete(route), get(route))) {
                if (!token.isEmpty()) request.header("Authorization", "Bearer " + token);
                mvc.perform(request)
                        .andExpect(status().isUnauthorized())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(header().string("WWW-Authenticate", "Bearer"));
            }
        }
        mvc.perform(get(route).header("Authorization", "Bearer a", "Bearer b"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(route).header("Authorization", "Basic abc"))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(users, organizations, rows);
        when(accounts.getById(VIEWER)).thenThrow(new AccountNotFoundException());
        for (var request : List.of(put(route), delete(route), get(route)))
            mvc.perform(authorized(request))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.code").value("ACCOUNT_PROVISIONING_REQUIRED"));
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void idempotentMutationAndMinimalStatusContracts(FollowRepository.Scope scope)
            throws Exception {
        String route = route(scope, TARGET.toString());
        when(rows.insertIfAbsent(scope, VIEWER, TARGET)).thenReturn(1, 0);
        when(rows.delete(scope, VIEWER, TARGET)).thenReturn(1, 0);
        for (int i = 0; i < 2; i++)
            for (var request : List.of(put(route), delete(route)))
                mvc.perform(authorized(request))
                        .andExpect(status().isNoContent())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andExpect(content().string(""));
        when(rows.exists(scope, VIEWER, TARGET)).thenReturn(true, false);
        for (boolean following : List.of(true, false))
            mvc.perform(authorized(get(route)))
                    .andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(
                            content()
                                    .json(
                                            "{\"targetId\":\""
                                                    + TARGET
                                                    + "\",\"following\":"
                                                    + following
                                                    + "}",
                                            org.springframework.test.json.JsonCompareMode.STRICT));
        verify(rows, times(2)).insertIfAbsent(scope, VIEWER, TARGET);
        verify(rows, times(2)).delete(scope, VIEWER, TARGET);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void invalidIdsMissingTargetsAndSuppliedIdentitiesAreSafe(FollowRepository.Scope scope)
            throws Exception {
        String route = route(scope, TARGET.toString());
        for (String id : List.of("invalid", "1-1-1-1-1"))
            for (var request :
                    List.of(put(route(scope, id)), delete(route(scope, id)), get(route(scope, id))))
                mvc.perform(authorized(request))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        for (var request : List.of(put(route), delete(route), get(route))) {
            mvc.perform(
                            authorized(request)
                                    .contentType("application/json")
                                    .content(
                                            "{\"follower_user_id\":\"" + UUID.randomUUID() + "\"}"))
                    .andExpect(status().isBadRequest());
        }
        for (var request : List.of(put(route), delete(route), get(route)))
            mvc.perform(authorized(request).queryParam("userId", UUID.randomUUID().toString()))
                    .andExpect(status().isBadRequest());
        when(users.existsById(TARGET)).thenReturn(false);
        when(organizations.existsById(TARGET)).thenReturn(false);
        for (var request : List.of(put(route), delete(route), get(route)))
            mvc.perform(authorized(request))
                    .andExpect(status().isNotFound())
                    .andExpect(
                            jsonPath("$.code")
                                    .value(
                                            scope == FollowRepository.Scope.USER
                                                    ? "MEMBER_NOT_FOUND"
                                                    : "ORGANIZATION_NOT_FOUND"));
        verifyNoInteractions(rows);
    }

    @Test
    void selfFollowIs400AndUnauthenticatedInvalidTargetIs401() throws Exception {
        mvc.perform(authorized(put(route(FollowRepository.Scope.USER, VIEWER.toString()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("SELF_FOLLOW_NOT_ALLOWED"));
        mvc.perform(put(route(FollowRepository.Scope.USER, "invalid")))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(rows);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void failuresAreSanitizedIncludingCommitFailures(FollowRepository.Scope scope)
            throws Exception {
        String route = route(scope, TARGET.toString());
        for (RuntimeException failure :
                List.of(
                        new DataAccessResourceFailureException("private SQL test-access"),
                        new DataIntegrityViolationException("private SQL test-access"),
                        new TransactionSystemException("private SQL test-access"),
                        new IllegalStateException("private SQL test-access"))) {
            doThrow(failure).when(rows).insertIfAbsent(scope, VIEWER, TARGET);
            var result =
                    mvc.perform(authorized(put(route)))
                            .andExpect(
                                    status().is(
                                                    failure instanceof IllegalStateException
                                                            ? 500
                                                            : 503))
                            .andReturn();
            assertThat(result.getResponse().getContentAsString())
                    .doesNotContain("private", "SQL", "test-access");
        }
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void methodsAndCorsMatchExistingConventions(FollowRepository.Scope scope) throws Exception {
        String route = route(scope, TARGET.toString());
        mvc.perform(post(route))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Allow", "GET, HEAD, PUT, DELETE, OPTIONS"));
        mvc.perform(
                        options(route)
                                .header("Origin", "https://frontend.example.test")
                                .header("Access-Control-Request-Method", "PUT")
                                .header("Access-Control-Request-Headers", "Authorization"))
                .andExpect(status().isOk())
                .andExpect(
                        header().string(
                                        "Access-Control-Allow-Origin",
                                        "https://frontend.example.test"));
    }
}
