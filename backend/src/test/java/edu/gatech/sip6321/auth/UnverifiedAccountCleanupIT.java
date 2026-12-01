package edu.gatech.sip6321.auth;

import static org.assertj.core.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Actual SQL and independent connections; no application context or hosted credentials. */
@Testcontainers
class UnverifiedAccountCleanupIT {
    @Container
    @SuppressWarnings("resource") // Lifecycle is owned by the Testcontainers extension.
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17-alpine")
                    .withInitScript("unverified-account-cleanup-bootstrap.sql");

    static JdbcTemplate jdbc;
    static boolean migrationPreservedRows;
    static final String CUTOFF = "2026-01-01T00:00:00Z";
    static final String NOW = "2026-11-08T06:00:00Z";
    UUID candidate;

    @BeforeAll
    static void migrate() throws Exception {
        var source = new PGSimpleDataSource();
        source.setURL(POSTGRES.getJdbcUrl());
        source.setUser(POSTGRES.getUsername());
        source.setPassword(POSTGRES.getPassword());
        jdbc = new JdbcTemplate(source);
        // Installer defaults must not expose new maintenance objects to another role.
        jdbc.execute("ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO cleanup_unprivileged");
        jdbc.execute("ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO cleanup_unprivileged");
        jdbc.execute(
                """
                INSERT INTO auth.users(id,email,created_at,raw_app_meta_data,encrypted_password)
                VALUES ('00000000-0000-0000-0000-000000000001','installation@example.test',
                        clock_timestamp()-interval '169 hours',
                        '{"provider":"email","providers":["email"]}', 'isolated-fixture-credential');
                INSERT INTO auth.identities(user_id,provider)
                VALUES ('00000000-0000-0000-0000-000000000001','email');
                INSERT INTO auth.one_time_tokens(user_id,token_type)
                VALUES ('00000000-0000-0000-0000-000000000001','confirmation_token')
                """);
        try (var connection = connection();
                var statement = connection.createStatement();
                var files = Files.list(Path.of("db/migrations"))) {
            for (var file : files.sorted().toList()) statement.execute(Files.readString(file));
        }
        migrationPreservedRows =
                jdbc.queryForObject("SELECT count(*) FROM auth.users", Long.class) == 1;
        jdbc.execute(
                "ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM cleanup_unprivileged");
        jdbc.execute("ALTER DEFAULT PRIVILEGES REVOKE USAGE ON SCHEMAS FROM cleanup_unprivileged");
    }

    @BeforeEach
    void reset() {
        jdbc.execute(
                "TRUNCATE public.users, public.organizations, auth.users, storage.objects CASCADE");
        candidate = pending();
    }

    static Connection connection() throws Exception {
        var connection =
                DriverManager.getConnection(
                        POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        try (var statement = connection.createStatement()) {
            statement.execute("SET statement_timeout='10s'; SET lock_timeout='5s'");
        }
        return connection;
    }

    UUID pending() {
        UUID id = UUID.randomUUID();
        jdbc.update(
                """
                INSERT INTO auth.users(id,email,created_at,raw_app_meta_data,encrypted_password)
                VALUES (?, ?, clock_timestamp()-interval '169 hours',
                        '{"provider":"email","providers":["email"]}', 'isolated-fixture-credential')
                """,
                id,
                id + "@example.test");
        jdbc.update("INSERT INTO auth.identities(user_id,provider) VALUES (?,'email')", id);
        jdbc.update(
                "INSERT INTO auth.one_time_tokens(user_id,token_type) VALUES (?,'confirmation_token')",
                id);
        return id;
    }

    long preflight() {
        return jdbc.queryForObject(
                "SELECT eligible_count FROM sip_maintenance.preflight_unverified_cleanup(?::timestamptz)",
                Long.class,
                CUTOFF);
    }

    int cleanup(int size) {
        var result =
                jdbc.queryForMap(
                        "SELECT * FROM sip_maintenance.cleanup_unverified_accounts(?::timestamptz,?)",
                        CUTOFF,
                        size);
        assertThat(result.get("selected_count")).isEqualTo(result.get("deleted_count"));
        assertThat(result.get("reference_at")).isNotNull();
        return (Integer) result.get("deleted_count");
    }

    boolean exists(UUID id) {
        return jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=?)", Boolean.class, id);
    }

    void change(String sql) {
        jdbc.execute(sql.replace("$id", "'" + candidate + "'"));
    }

    @Test
    void eligibleDeletionCascadesOnlyReviewedAuthRecordsAndIsIdempotent() {
        assertThat(preflight()).isEqualTo(1);
        assertThat(cleanup(100)).isEqualTo(1);
        assertThat(exists(candidate)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth.identities", Long.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth.one_time_tokens", Long.class))
                .isZero();
        assertThat(cleanup(100)).isZero();
        assertThat(preflight()).isZero();
    }

    static Stream<String> preservationChanges() {
        return Stream.of(
                "UPDATE auth.users SET created_at=clock_timestamp()-interval '167 hours' WHERE id=$id",
                "UPDATE auth.users SET created_at=clock_timestamp() WHERE id=$id",
                "UPDATE auth.users SET email_confirmed_at=clock_timestamp() WHERE id=$id",
                "UPDATE auth.users SET email_confirmed_at=created_at,created_at='2025-01-01Z' WHERE id=$id",
                "UPDATE auth.users SET email_confirmed_at=clock_timestamp(),created_at=clock_timestamp() WHERE id=$id",
                "UPDATE auth.users SET created_at='2025-12-31T23:59:59Z' WHERE id=$id",
                "UPDATE auth.users SET phone_confirmed_at=clock_timestamp() WHERE id=$id",
                "UPDATE auth.users SET is_anonymous=true WHERE id=$id",
                "UPDATE auth.users SET is_sso_user=true WHERE id=$id",
                "UPDATE auth.users SET invited_at=created_at WHERE id=$id",
                "UPDATE auth.users SET last_sign_in_at=created_at WHERE id=$id",
                "UPDATE auth.users SET deleted_at=created_at WHERE id=$id",
                "UPDATE auth.users SET banned_until='2000-01-01Z' WHERE id=$id",
                "UPDATE auth.users SET raw_app_meta_data=NULL WHERE id=$id",
                "UPDATE auth.users SET raw_app_meta_data='{}' WHERE id=$id",
                "UPDATE auth.users SET raw_app_meta_data='{\"provider\":\"email\",\"providers\":[]}' WHERE id=$id",
                "UPDATE auth.users SET raw_app_meta_data='{\"provider\":\"google\",\"providers\":[\"email\"]}' WHERE id=$id",
                "UPDATE auth.users SET raw_app_meta_data='{\"provider\":\"email\",\"providers\":[\"email\",\"google\"]}' WHERE id=$id",
                "UPDATE auth.users SET raw_app_meta_data='{\"provider\":\"email\",\"providers\":\"email\"}' WHERE id=$id",
                "UPDATE auth.users SET encrypted_password='' WHERE id=$id",
                "UPDATE auth.users SET encrypted_password=NULL WHERE id=$id",
                "UPDATE auth.users SET email=NULL WHERE id=$id",
                "UPDATE auth.users SET email='  ' WHERE id=$id",
                "UPDATE auth.users SET email='invalid' WHERE id=$id",
                "UPDATE auth.users SET created_at=NULL WHERE id=$id",
                "UPDATE auth.users SET created_at='infinity' WHERE id=$id",
                "UPDATE auth.users SET created_at='-infinity' WHERE id=$id",
                "UPDATE auth.users SET created_at=clock_timestamp()+interval '1 hour' WHERE id=$id",
                "DELETE FROM auth.identities WHERE user_id=$id",
                "UPDATE auth.identities SET provider='phone' WHERE user_id=$id",
                "INSERT INTO auth.identities(user_id,provider) VALUES ($id,'google')",
                "INSERT INTO auth.sessions(user_id) VALUES ($id)",
                "INSERT INTO storage.objects(owner) VALUES ($id)",
                "INSERT INTO storage.objects(owner_id) VALUES ($id::text)",
                "INSERT INTO auth.one_time_tokens(user_id,token_type) VALUES ($id,'recovery_token')");
    }

    @ParameterizedTest(name = "preserves: {0}")
    @MethodSource("preservationChanges")
    void preservesExcludedAccounts(String sql) {
        change(sql);
        assertThat(preflight()).isZero();
        assertThat(cleanup(100)).isZero();
        assertThat(exists(candidate)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"STANDARD", "OWNER", "ADMIN"})
    void preservesApplicationProfilesAndOrganizationPermissions(String role) {
        UUID org =
                jdbc.queryForObject(
                        "INSERT INTO public.organizations(name) VALUES ('Fixture') RETURNING id",
                        UUID.class);
        jdbc.update(
                """
                INSERT INTO public.users(id,email,role,first_name,last_name,organization_id,organization_role)
                VALUES (?,?,'STANDARD','First','Last',?,?)
                """,
                candidate,
                candidate + "@example.test",
                role.equals("STANDARD") ? null : org,
                role.equals("STANDARD") ? null : role);
        var before = jdbc.queryForList("SELECT * FROM public.users");
        assertThat(preflight()).isZero();
        assertThat(cleanup(100)).isZero();
        assertThat(jdbc.queryForList("SELECT * FROM public.users")).isEqualTo(before);
        assertThat(exists(candidate)).isTrue();
    }

    @Test
    void preservesConflictingApplicationEmailWithoutMerging() {
        UUID other = pending();
        jdbc.update(
                "INSERT INTO public.users(id,email,role,first_name,last_name) VALUES (?,?,'STANDARD','A','B')",
                other,
                (candidate + "@example.test").toUpperCase());
        assertThat(preflight()).isZero();
        assertThat(cleanup(100)).isZero();
        assertThat(exists(candidate)).isTrue();
    }

    static Stream<org.junit.jupiter.params.provider.Arguments> boundaries() {
        return Stream.of(
                org.junit.jupiter.params.provider.Arguments.of("2026-11-01T06:00:00Z", true),
                org.junit.jupiter.params.provider.Arguments.of(
                        "2026-11-01T06:00:00.000001Z", false),
                org.junit.jupiter.params.provider.Arguments.of("2026-11-01T05:59:59.999999Z", true),
                org.junit.jupiter.params.provider.Arguments.of(CUTOFF, true),
                org.junit.jupiter.params.provider.Arguments.of(
                        "2025-12-31T23:59:59.999999Z", false));
    }

    @ParameterizedTest
    @MethodSource("boundaries")
    void exactElapsedHourAndRolloutBoundaries(String createdAt, boolean eligible) {
        jdbc.update(
                "UPDATE auth.users SET created_at=?::timestamptz WHERE id=?", createdAt, candidate);
        for (String zone : new String[] {"UTC", "America/New_York", "Pacific/Auckland"}) {
            jdbc.execute("SET TIME ZONE '" + zone + "'");
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT count(*) FROM sip_maintenance.eligible_unverified_ids(?::timestamptz,?::timestamptz)",
                                    Long.class,
                                    CUTOFF,
                                    NOW))
                    .isEqualTo(eligible ? 1L : 0L);
        }
        jdbc.execute("SET TIME ZONE 'UTC'");
    }

    @Test
    void resendDoesNotResetAgeAndEditableNamesAreNotRequired() {
        change("UPDATE auth.users SET confirmation_sent_at=clock_timestamp() WHERE id=$id");
        assertThat(preflight()).isEqualTo(1);
        assertThat(cleanup(100)).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"2026-03-15T06:00:00Z", "2026-11-08T05:00:00Z"})
    void elapsedHoursCrossBothDaylightSavingTransitions(String referenceAt) throws Exception {
        var threshold = OffsetDateTime.parse(referenceAt).minusHours(168);
        try (var c = connection();
                var s = c.createStatement()) {
            s.execute("SET TIME ZONE 'America/New_York'");
            try (var update = c.prepareStatement("UPDATE auth.users SET created_at=? WHERE id=?")) {
                update.setObject(1, threshold);
                update.setObject(2, candidate);
                update.executeUpdate();
            }
            try (var query =
                    c.prepareStatement(
                            "SELECT count(*) FROM sip_maintenance.eligible_unverified_ids(?::timestamptz,?::timestamptz)")) {
                query.setString(1, CUTOFF);
                query.setString(2, referenceAt);
                try (var result = query.executeQuery()) {
                    assertThat(result.next()).isTrue();
                    assertThat(result.getLong(1)).isEqualTo(1);
                }
                s.execute("UPDATE auth.users SET created_at=created_at+interval '1 microsecond'");
                try (var result = query.executeQuery()) {
                    assertThat(result.next()).isTrue();
                    assertThat(result.getLong(1)).isZero();
                }
            }
        }
    }

    @Test
    void preflightIsReadOnlyAndMatchesDeletionForStableData() throws Exception {
        pending();
        var before = jdbc.queryForList("SELECT id,created_at FROM auth.users ORDER BY id");
        try (var c = connection();
                var s = c.createStatement()) {
            c.setReadOnly(true);
            c.setAutoCommit(false);
            try (var r =
                    s.executeQuery(
                            "SELECT eligible_count FROM sip_maintenance.preflight_unverified_cleanup('"
                                    + CUTOFF
                                    + "')")) {
                assertThat(r.next()).isTrue();
                assertThat(r.getLong(1)).isEqualTo(2);
            }
            c.rollback();
        }
        assertThat(jdbc.queryForList("SELECT id,created_at FROM auth.users ORDER BY id"))
                .isEqualTo(before);
        assertThat(cleanup(100)).isEqualTo(2);
    }

    @Test
    void boundedBatchesUseOldestThenUuidOrder() {
        UUID second = pending();
        UUID third = pending();
        jdbc.update(
                "UPDATE auth.users SET created_at=clock_timestamp()-interval '170 hours' WHERE id=?",
                candidate);
        assertThat(cleanup(1)).isEqualTo(1);
        assertThat(exists(candidate)).isFalse();
        jdbc.execute("UPDATE auth.users SET created_at='2026-01-01Z'");
        UUID first =
                jdbc.queryForObject("SELECT id FROM auth.users ORDER BY id LIMIT 1", UUID.class);
        assertThat(cleanup(1)).isEqualTo(1);
        assertThat(exists(first)).isFalse();
        assertThat(cleanup(100)).isEqualTo(1);
        assertThat(exists(second)).isFalse();
        assertThat(exists(third)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"NULL", "'infinity'", "'-infinity'", "'2999-01-01Z'", "'invalid'"})
    void invalidCutoffFailsClosed(String cutoff) {
        for (String function :
                new String[] {"preflight_unverified_cleanup", "cleanup_unverified_accounts"}) {
            assertThatThrownBy(
                            () ->
                                    jdbc.execute(
                                            "SELECT * FROM sip_maintenance."
                                                    + function
                                                    + "("
                                                    + cutoff
                                                    + "::timestamptz)"))
                    .isInstanceOf(DataAccessException.class);
        }
        assertThat(exists(candidate)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"NULL", "0", "-1", "101", "2147483647"})
    void invalidBatchFailsClosed(String batch) {
        assertThatThrownBy(
                        () ->
                                jdbc.execute(
                                        "SELECT * FROM sip_maintenance.cleanup_unverified_accounts('"
                                                + CUTOFF
                                                + "',"
                                                + batch
                                                + ")"))
                .isInstanceOf(DataAccessException.class);
        assertThat(exists(candidate)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"anon", "authenticated", "cleanup_unprivileged"})
    void unauthorizedRolesCannotExecuteAnyMaintenanceInterface(String role) throws Exception {
        try (var c = connection();
                var s = c.createStatement()) {
            s.execute("SET ROLE " + role);
            for (String query :
                    new String[] {
                        "SELECT * FROM sip_maintenance.preflight_unverified_cleanup('"
                                + CUTOFF
                                + "')",
                        "SELECT * FROM sip_maintenance.cleanup_unverified_accounts('"
                                + CUTOFF
                                + "')",
                        "SELECT * FROM sip_maintenance.eligible_unverified_ids('"
                                + CUTOFF
                                + "',now())",
                        "SELECT sip_maintenance.dependencies_allow_cleanup('" + candidate + "')",
                        "SELECT sip_maintenance.validate_cleanup_inputs('" + CUTOFF + "',now(),1)"
                    }) {
                assertThatThrownBy(() -> s.execute(query))
                        .isInstanceOf(java.sql.SQLException.class)
                        .extracting("SQLState")
                        .isEqualTo("42501");
            }
        }
        assertThat(
                        jdbc.queryForObject(
                                "SELECT has_table_privilege(?, 'auth.users', 'DELETE')",
                                Boolean.class,
                                role))
                .isFalse();
        assertThat(exists(candidate)).isTrue();
    }

    @Test
    void installationIsAdditivePrivateAndDoesNotActivateCron() {
        assertThat(migrationPreservedRows).isTrue();
        assertThat(jdbc.queryForObject("SELECT to_regnamespace('cron') IS NULL", Boolean.class))
                .isTrue();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='sip_maintenance' AND p.prosecdef",
                                Long.class))
                .isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT confdeltype::text FROM pg_constraint WHERE conname='users_auth_user_fkey'",
                                String.class))
                .isEqualTo("a");
    }

    @ParameterizedTest
    @ValueSource(strings = {"NO ACTION", "CASCADE", "SET NULL"})
    void unexpectedDependencyIsPreservedRegardlessOfDeleteAction(String action) {
        jdbc.execute(
                "CREATE TABLE public.cleanup_dependency(user_id uuid REFERENCES auth.users(id) ON DELETE "
                        + action
                        + ")");
        try {
            jdbc.update("INSERT INTO public.cleanup_dependency VALUES (?)", candidate);
            assertThat(preflight()).isZero();
            assertThat(cleanup(100)).isZero();
            assertThat(exists(candidate)).isTrue();
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT count(*) FROM public.cleanup_dependency", Long.class))
                    .isEqualTo(1);
        } finally {
            jdbc.execute("DROP TABLE public.cleanup_dependency");
        }
    }

    @Test
    void unexpectedSecondLevelCascadeFailsClosed() {
        jdbc.execute(
                "CREATE TABLE public.cleanup_dependency(identity_id uuid REFERENCES auth.identities(id) ON DELETE CASCADE)");
        try {
            assertThat(preflight()).isZero();
            assertThat(cleanup(100)).isZero();
            assertThat(exists(candidate)).isTrue();
        } finally {
            jdbc.execute("DROP TABLE public.cleanup_dependency");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"trigger", "foreign_key"})
    void databaseFailureRollsBackEntireBatchAndSanitizesError(String failure) {
        pending();
        jdbc.execute("CREATE SEQUENCE public.cleanup_attempt");
        jdbc.execute(
                "CREATE TABLE public.cleanup_dependency(user_id uuid REFERENCES auth.users(id))");
        jdbc.execute(
                "CREATE FUNCTION public.cleanup_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
                        + "IF nextval('public.cleanup_attempt')=2 THEN "
                        + (failure.equals("trigger")
                                ? "RAISE EXCEPTION 'private-fixture-detail'; "
                                : "INSERT INTO public.cleanup_dependency VALUES (OLD.id); ")
                        + "END IF; RETURN OLD; END $$");
        jdbc.execute(
                "CREATE TRIGGER cleanup_failure BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.cleanup_failure()");
        try {
            assertThatThrownBy(() -> cleanup(100))
                    .isInstanceOf(DataAccessException.class)
                    .hasMessageContaining("cleanup batch rolled back")
                    .hasMessageNotContaining("private-fixture-detail");
            assertThat(preflight()).isEqualTo(2);
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT last_value FROM public.cleanup_attempt", Long.class))
                    .isEqualTo(2);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM auth.identities", Long.class))
                    .isEqualTo(2);
        } finally {
            jdbc.execute(
                    "DROP TRIGGER cleanup_failure ON auth.users; DROP FUNCTION public.cleanup_failure()");
            jdbc.execute(
                    "DROP TABLE public.cleanup_dependency; DROP SEQUENCE public.cleanup_attempt");
        }
    }

    @Test
    void missingReviewedCascadeFailsClosedWithoutMutation() {
        jdbc.execute("ALTER TABLE auth.identities DROP CONSTRAINT identities_user_id_fkey");
        try {
            assertThatThrownBy(this::preflight)
                    .isInstanceOf(DataAccessException.class)
                    .hasMessageContaining("preflight failed");
            assertThatThrownBy(() -> cleanup(100))
                    .isInstanceOf(DataAccessException.class)
                    .hasMessageContaining("batch rolled back");
            assertThat(exists(candidate)).isTrue();
        } finally {
            jdbc.execute(
                    "ALTER TABLE auth.identities ADD CONSTRAINT identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE");
        }
    }

    @Test
    void restrictedInvokerCannotMistakeRlsHiddenProfilesForAbsence() throws Exception {
        jdbc.execute("GRANT USAGE ON SCHEMA sip_maintenance,auth,storage TO cleanup_unprivileged");
        jdbc.execute(
                "GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA sip_maintenance TO cleanup_unprivileged");
        jdbc.execute(
                "GRANT SELECT ON ALL TABLES IN SCHEMA auth,storage,public TO cleanup_unprivileged");
        try (var c = connection();
                var s = c.createStatement()) {
            s.execute("SET ROLE cleanup_unprivileged");
            assertThatThrownBy(
                            () ->
                                    s.execute(
                                            "SELECT * FROM sip_maintenance.preflight_unverified_cleanup('"
                                                    + CUTOFF
                                                    + "')"))
                    .isInstanceOf(java.sql.SQLException.class)
                    .hasMessageContaining("preflight failed");
            assertThat(exists(candidate)).isTrue();
        } finally {
            jdbc.execute(
                    "REVOKE ALL ON SCHEMA sip_maintenance,auth,storage FROM cleanup_unprivileged");
            jdbc.execute(
                    "REVOKE ALL ON ALL FUNCTIONS IN SCHEMA sip_maintenance FROM cleanup_unprivileged");
            jdbc.execute(
                    "REVOKE ALL ON ALL TABLES IN SCHEMA auth,storage,public FROM cleanup_unprivileged");
        }
    }

    @Test
    void concurrentIdentityChangeIsRecheckedAfterChildLock() throws Exception {
        try (var c = connection();
                var s = c.createStatement();
                var executor = Executors.newSingleThreadExecutor()) {
            c.setAutoCommit(false);
            s.execute(
                    "UPDATE auth.identities SET provider='google' WHERE user_id='"
                            + candidate
                            + "'");
            var result =
                    executor.submit(
                            () ->
                                    jdbc.queryForMap(
                                            "SELECT * FROM sip_maintenance.cleanup_unverified_accounts('"
                                                    + CUTOFF
                                                    + "',100)"));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            boolean blocked = false;
            while (System.nanoTime() < deadline) {
                if (jdbc.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid))>0 AND query LIKE 'SELECT * FROM sip_maintenance.cleanup_unverified_accounts%')",
                        Boolean.class)) {
                    blocked = true;
                    break;
                }
                Thread.sleep(10);
            }
            c.commit();
            assertThat(blocked).isTrue();
            var counts = result.get(10, TimeUnit.SECONDS);
            assertThat(counts.get("selected_count")).isEqualTo(1);
            assertThat(counts.get("deleted_count")).isEqualTo(0);
        }
        assertThat(exists(candidate)).isTrue();
    }

    @Test
    void overlappingInvocationsSkipLockedRowsAndNeverDoubleCount() throws Exception {
        UUID other = pending();
        try (var c = connection();
                var s = c.createStatement()) {
            c.setAutoCommit(false);
            try (var r =
                    s.executeQuery(
                            "SELECT deleted_count FROM sip_maintenance.cleanup_unverified_accounts('"
                                    + CUTOFF
                                    + "',1)")) {
                assertThat(r.next()).isTrue();
                assertThat(r.getInt(1)).isEqualTo(1);
            }
            assertThat(cleanup(100)).isEqualTo(1);
            c.commit();
        }
        assertThat(exists(candidate)).isFalse();
        assertThat(exists(other)).isFalse();
        assertThat(cleanup(100)).isZero();
    }

    @Test
    void confirmationCommittedBeforeLockPreservesAccount() throws Exception {
        try (var c = connection();
                var s = c.createStatement()) {
            c.setAutoCommit(false);
            s.execute(
                    "UPDATE auth.users SET email_confirmed_at=clock_timestamp() WHERE id='"
                            + candidate
                            + "'");
            // An in-flight confirmation holds the row: SKIP LOCKED must not delete it.
            assertThat(cleanup(100)).isZero();
            c.commit();
        }
        assertThat(cleanup(100)).isZero();
        assertThat(exists(candidate)).isTrue();
    }

    @Test
    void committedConcurrentProfilePreventsDeletion() throws Exception {
        try (var c = connection();
                var s = c.createStatement();
                var executor = Executors.newSingleThreadExecutor()) {
            c.setAutoCommit(false);
            s.execute(
                    "INSERT INTO public.users(id,email,role,first_name,last_name) VALUES ('"
                            + candidate
                            + "','profile@example.test','STANDARD','First','Last')");
            var result = executor.submit(() -> cleanup(100));
            awaitTableLock();
            c.commit();
            assertThat(result.get(10, TimeUnit.SECONDS)).isZero();
        }
        assertThat(exists(candidate)).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.users", Long.class))
                .isEqualTo(1);
    }

    @Test
    void concurrentStorageOwnershipPreventsDeletion() throws Exception {
        try (var c = connection();
                var s = c.createStatement();
                var executor = Executors.newSingleThreadExecutor()) {
            c.setAutoCommit(false);
            s.execute("INSERT INTO storage.objects(owner_id) VALUES ('" + candidate + "')");
            var result = executor.submit(() -> cleanup(100));
            awaitTableLock();
            c.commit();
            assertThat(result.get(10, TimeUnit.SECONDS)).isZero();
        }
        assertThat(exists(candidate)).isTrue();
    }

    void awaitTableLock() throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            if (jdbc.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE mode='ShareLock' AND NOT granted AND relation IN ('public.users'::regclass,'storage.objects'::regclass))",
                    Boolean.class)) return;
            Thread.sleep(10);
        }
        fail("Cleanup did not reach the expected table lock");
    }

    @Test
    void strongerIsolationIsRejected() throws Exception {
        try (var c = connection();
                var s = c.createStatement()) {
            c.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            c.setAutoCommit(false);
            assertThatThrownBy(
                            () ->
                                    s.execute(
                                            "SELECT * FROM sip_maintenance.cleanup_unverified_accounts('"
                                                    + CUTOFF
                                                    + "')"))
                    .isInstanceOf(java.sql.SQLException.class)
                    .extracting("SQLState")
                    .isEqualTo("22023");
            c.rollback();
        }
        assertThat(exists(candidate)).isTrue();
    }
}
