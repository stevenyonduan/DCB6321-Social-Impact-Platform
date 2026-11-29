package edu.gatech.sip6321.account.follows;

import static edu.gatech.sip6321.account.follows.FollowRepository.Scope.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.organization.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import javax.sql.DataSource;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Real manual migrations and real application transactions; only external Auth is mocked. */
@Testcontainers
@ActiveProfiles("database")
@AutoConfigureMockMvc
@SpringBootTest(properties = "SIP_AUTH_ENABLED=true")
class FollowPersistenceIT {
    @SuppressWarnings("resource")
    @Container
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17-alpine")
                    .withInitScript("account-test-bootstrap.sql");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("SIP_DB_URL", POSTGRES::getJdbcUrl);
        registry.add("SIP_DB_USERNAME", POSTGRES::getUsername);
        registry.add("SIP_DB_PASSWORD", POSTGRES::getPassword);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource source;
    @Autowired FollowService service;
    @Autowired ProfileService profiles;
    @Autowired OrganizationAuthorization authorization;
    @Autowired FollowRepository rows;
    @Autowired TransactionTemplate transactions;
    @Autowired MockMvc mvc;
    @MockitoBean SupabaseAuthClient auth;
    UUID a, b, c, organization;

    @BeforeAll
    static void migrate(@Autowired DataSource source, @Autowired JdbcTemplate jdbc)
            throws Exception {
        try (var connection = source.getConnection();
                var statement = connection.createStatement()) {
            for (String name :
                    List.of(
                            "V001__create_users.sql",
                            "V002__create_organizations.sql",
                            "V003__create_events.sql",
                            "V004__organization_management.sql",
                            "V005__create_event_registrations.sql",
                            "V006__create_social_posts.sql",
                            "V007__create_interests.sql",
                            "V008__unified_social_feed_index.sql",
                            "V009__global_opportunities_index.sql"))
                statement.execute(Files.readString(Path.of("db/migrations", name)));
            // Existing records must survive the additive migration unchanged.
            insertAccount(jdbc);
            insertOrganization(jdbc);
            var accounts = jdbc.queryForList("SELECT * FROM public.users ORDER BY id");
            var organizations = jdbc.queryForList("SELECT * FROM public.organizations ORDER BY id");
            statement.execute(Files.readString(Path.of("db/migrations/V010__create_follows.sql")));
            assertThat(jdbc.queryForList("SELECT * FROM public.users ORDER BY id"))
                    .isEqualTo(accounts);
            assertThat(jdbc.queryForList("SELECT * FROM public.organizations ORDER BY id"))
                    .isEqualTo(organizations);
        }
    }

    @BeforeEach
    void setup() {
        jdbc.execute("DELETE FROM public.user_follows");
        jdbc.execute("DELETE FROM public.organization_follows");
        a = account("a");
        b = account("b");
        c = account("c");
        organization = insertOrganization(jdbc);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void repeatedHttpRequestsPersistAcrossFreshSessionsAndIndependentReaders(
            FollowRepository.Scope scope) throws Exception {
        UUID target = target(scope);
        String route = FollowControllerTest.route(scope, target.toString());
        for (int i = 0; i < 2; i++)
            mvc.perform(put(route).header("Authorization", "Bearer a"))
                    .andExpect(status().isNoContent());
        assertThat(count(scope)).isEqualTo(1);
        // New token and independent repository instance read the committed database state.
        when(auth.verifyAccessToken("fresh-a")).thenReturn(a);
        mvc.perform(get(route).header("Authorization", "Bearer fresh-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.following").value(true));
        var freshRepository = new FollowRepository(JdbcClient.create(source));
        assertThat(freshRepository.exists(scope, a, target)).isTrue();
        assertThat(service.status(headers("c"), target.toString(), scope).following()).isFalse();
        if (scope == USER)
            assertThat(service.status(headers("b"), a.toString(), USER).following()).isFalse();
        service.follow(headers("c"), target.toString(), scope);
        for (int i = 0; i < 2; i++)
            mvc.perform(delete(route).header("Authorization", "Bearer a"))
                    .andExpect(status().isNoContent());
        assertThat(freshRepository.exists(scope, a, target)).isFalse();
        assertThat(freshRepository.exists(scope, c, target)).isTrue();
        assertThat(count(scope)).isEqualTo(1);
        service.unfollow(headers("c"), target.toString(), scope);
        assertThat(count(scope)).isZero();
    }

    @Test
    void followingOrganizationsDoesNotChangeAssociationOrGrantManagement() throws Exception {
        var before = profiles.me(headers("a"));
        var second = insertOrganization(jdbc);
        service.follow(headers("a"), organization.toString(), ORGANIZATION);
        service.follow(headers("a"), second.toString(), ORGANIZATION);
        service.follow(headers("b"), organization.toString(), ORGANIZATION);
        assertThat(count(ORGANIZATION)).isEqualTo(3);
        assertThat(profiles.me(headers("a"))).isEqualTo(before);
        assertThatThrownBy(() -> authorization.manager(headers("a")))
                .isInstanceOf(OrganizationFailure.class);
        mvc.perform(
                        patch("/api/organizations/" + organization)
                                .header("Authorization", "Bearer a")
                                .contentType("application/json")
                                .content("{\"name\":\"Unauthorized\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/users/" + b).header("Authorization", "Bearer a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").doesNotExist());
        mvc.perform(get("/api/organizations/" + organization).header("Authorization", "Bearer a"))
                .andExpect(status().isOk());
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void concurrentFollowAndUnfollowRequestsRemainIdempotent(FollowRepository.Scope scope)
            throws Exception {
        UUID target = target(scope);
        concurrent(() -> service.follow(headers("a"), target.toString(), scope));
        assertThat(count(scope)).isEqualTo(1);
        concurrent(() -> service.unfollow(headers("a"), target.toString(), scope));
        assertThat(count(scope)).isZero();
    }

    @Test
    void serviceAndDatabaseRejectSelfFollows() {
        assertThatThrownBy(() -> service.follow(headers("a"), a.toString(), USER))
                .isInstanceOf(FollowFailure.class);
        assertThatThrownBy(
                        () ->
                                transactions.executeWithoutResult(
                                        status -> rows.insertIfAbsent(USER, a, a)))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(count(USER)).isZero();
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void databaseEnforcesUniqueForeignKeysNullabilityDefaultsAndNoAction(
            FollowRepository.Scope scope) {
        UUID target = target(scope);
        service.follow(headers("a"), target.toString(), scope);
        String insert =
                "INSERT INTO public.%s (follower_user_id, %s) VALUES (?, ?)"
                        .formatted(scope.table, scope.targetColumn);
        assertThatThrownBy(() -> jdbc.update(insert, a, target))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(insert, UUID.randomUUID(), target))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(insert, a, UUID.randomUUID()))
                .isInstanceOf(DataIntegrityViolationException.class);
        for (String column : List.of("follower_user_id", scope.targetColumn, "created_at"))
            assertThatThrownBy(
                            () ->
                                    jdbc.execute(
                                            "UPDATE public."
                                                    + scope.table
                                                    + " SET "
                                                    + column
                                                    + " = NULL"))
                    .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT created_at FROM public." + scope.table,
                                java.time.OffsetDateTime.class))
                .isNotNull();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=? AND column_name='created_at'",
                                String.class,
                                scope.table))
                .isEqualTo("timestamp with time zone");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM public.users WHERE id=?", a))
                .isInstanceOf(DataIntegrityViolationException.class);
        String targetTable = scope == USER ? "users" : "organizations";
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "DELETE FROM public." + targetTable + " WHERE id=?",
                                        target))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "UPDATE public." + targetTable + " SET id=? WHERE id=?",
                                        UUID.randomUUID(),
                                        target))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM pg_constraint WHERE conrelid=CAST(? AS regclass) AND contype='f' AND convalidated AND confdeltype='a' AND confupdtype='a'",
                                Integer.class,
                                "public." + scope.table))
                .isEqualTo(2);
        assertThat(count(scope)).isEqualTo(1);
    }

    @ParameterizedTest
    @EnumSource(FollowRepository.Scope.class)
    void migrationIndexesAndEffectiveBrowserRestrictions(FollowRepository.Scope scope)
            throws Exception {
        assertThat(
                        jdbc.queryForList(
                                "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=? ORDER BY ordinal_position",
                                String.class,
                                scope.table))
                .containsExactly("follower_user_id", scope.targetColumn, "created_at");
        assertThat(
                        jdbc.queryForList(
                                "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename=?",
                                String.class,
                                scope.table))
                .anyMatch(
                        s ->
                                s.contains("UNIQUE")
                                        && s.contains(
                                                "(follower_user_id, " + scope.targetColumn + ")"))
                .anyMatch(s -> s.contains("(" + scope.targetColumn + ", follower_user_id)"));
        assertThat(
                        jdbc.queryForObject(
                                "SELECT relrowsecurity FROM pg_class WHERE oid=CAST(? AS regclass)",
                                Boolean.class,
                                "public." + scope.table))
                .isTrue();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename=?",
                                Integer.class,
                                scope.table))
                .isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM information_schema.table_privileges WHERE table_schema='public' AND table_name=? AND grantee='PUBLIC'",
                                Integer.class,
                                scope.table))
                .isZero();
        for (String role : List.of("anon", "authenticated")) {
            for (String privilege :
                    List.of(
                            "SELECT",
                            "INSERT",
                            "UPDATE",
                            "DELETE",
                            "TRUNCATE",
                            "REFERENCES",
                            "TRIGGER"))
                assertThat(
                                jdbc.queryForObject(
                                        "SELECT has_table_privilege(?, ?, ?)",
                                        Boolean.class,
                                        role,
                                        "public." + scope.table,
                                        privilege))
                        .isFalse();
            try (var connection = source.getConnection();
                    var statement = connection.createStatement()) {
                statement.execute("SET ROLE " + role);
                try {
                    for (String sql :
                            List.of(
                                    "SELECT * FROM public." + scope.table,
                                    "INSERT INTO public.%s (follower_user_id,%s) VALUES ('%s','%s')"
                                            .formatted(
                                                    scope.table,
                                                    scope.targetColumn,
                                                    a,
                                                    target(scope)),
                                    "UPDATE public." + scope.table + " SET created_at=NOW()",
                                    "DELETE FROM public." + scope.table))
                        assertThatThrownBy(() -> statement.execute(sql))
                                .isInstanceOf(java.sql.SQLException.class)
                                .satisfies(
                                        e ->
                                                assertThat(
                                                                ((java.sql.SQLException) e)
                                                                        .getSQLState())
                                                        .isEqualTo("42501"));
                } finally {
                    statement.execute("RESET ROLE");
                }
            }
        }
    }

    private static void concurrent(Runnable action) throws Exception {
        try (var executor = Executors.newFixedThreadPool(6)) {
            var start = new CountDownLatch(1);
            var futures = new ArrayList<Future<?>>();
            for (int i = 0; i < 6; i++)
                futures.add(
                        executor.submit(
                                () -> {
                                    start.await();
                                    action.run();
                                    return null;
                                }));
            start.countDown();
            for (var future : futures) future.get(20, TimeUnit.SECONDS);
        }
    }

    private UUID target(FollowRepository.Scope scope) {
        return scope == USER ? b : organization;
    }

    private int count(FollowRepository.Scope scope) {
        return jdbc.queryForObject("SELECT count(*) FROM public." + scope.table, Integer.class);
    }

    private static List<String> headers(String token) {
        return List.of("Bearer " + token);
    }

    private UUID account(String token) {
        var id = insertAccount(jdbc);
        when(auth.verifyAccessToken(token)).thenReturn(id);
        return id;
    }

    private static UUID insertAccount(JdbcTemplate jdbc) {
        var id = UUID.randomUUID();
        jdbc.update("INSERT INTO auth.users(id) VALUES (?)", id);
        jdbc.update(
                "INSERT INTO public.users(id,email,role,first_name,last_name) VALUES (?,?,'STANDARD','Test','Member')",
                id,
                id + "@example.test");
        return id;
    }

    private static UUID insertOrganization(JdbcTemplate jdbc) {
        return jdbc.queryForObject(
                "INSERT INTO public.organizations(name) VALUES ('Test Organization') RETURNING id",
                UUID.class);
    }
}
