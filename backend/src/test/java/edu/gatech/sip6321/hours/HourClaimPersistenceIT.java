package edu.gatech.sip6321.hours;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.auth.SupabaseAuthClient;
import edu.gatech.sip6321.organization.*;
import java.math.BigDecimal;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import javax.sql.DataSource;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@ActiveProfiles("database")
@AutoConfigureMockMvc
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.MOCK,
        properties = "SIP_AUTH_ENABLED=true")
class HourClaimPersistenceIT {
    @Container
    @SuppressWarnings("resource") // Lifecycle is owned by the Testcontainers extension.
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17-alpine")
                    .withInitScript("account-test-bootstrap.sql");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry r) {
        r.add("SIP_DB_URL", POSTGRES::getJdbcUrl);
        r.add("SIP_DB_USERNAME", POSTGRES::getUsername);
        r.add("SIP_DB_PASSWORD", POSTGRES::getPassword);
    }

    @Autowired DataSource source;
    @Autowired HourClaimService service;
    @MockitoSpyBean HourClaimRepository rows;
    @Autowired PlatformTransactionManager transactions;
    @Autowired OrganizationManagementService organizations;
    @Autowired MockMvc mvc;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean Clock clock;
    static final Instant NOW = Instant.parse("2026-11-30T12:00:00.123456Z");
    JdbcTemplate jdbc;
    UUID org, otherOrg, owner, admin, volunteer, otherVolunteer, otherOwner;

    @BeforeAll
    static void migrate(@Autowired DataSource source) throws Exception {
        try (var connection = source.getConnection();
                var statement = connection.createStatement();
                var files = Files.list(Path.of("db/migrations"))) {
            for (var path : files.sorted().toList()) statement.execute(Files.readString(path));
        }
    }

    @BeforeEach
    void setup() {
        jdbc = new JdbcTemplate(source);
        jdbc.execute(
                "TRUNCATE public.logged_hours,public.organization_management_audit,public.events,public.users,public.organizations,auth.users CASCADE");
        when(clock.instant()).thenReturn(NOW);
        org = organization();
        otherOrg = organization();
        owner = account("owner", org, "OWNER");
        admin = account("admin", org, "ADMIN");
        volunteer = account("volunteer", null, null);
        otherVolunteer = account("other", null, null);
        otherOwner = account("other-owner", otherOrg, "OWNER");
    }

    UUID organization() {
        return jdbc.queryForObject(
                "INSERT INTO public.organizations(name) VALUES ('Food Bank') RETURNING id",
                UUID.class);
    }

    UUID account(String token, UUID organization, String role) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO auth.users VALUES (?)", id);
        jdbc.update(
                "INSERT INTO public.users(id,email,role,first_name,last_name,organization_id,organization_role) VALUES (?,?,'STANDARD',?,'Volunteer',?,?)",
                id,
                token + "@example.test",
                token,
                organization,
                role);
        when(auth.verifyAccessToken(token)).thenReturn(id);
        return id;
    }

    List<String> headers(String token) {
        return List.of("Bearer " + token);
    }

    SubmitHourClaimRequest request(UUID organization, UUID event, LocalDate date) {
        return new SubmitHourClaimRequest(
                organization,
                event,
                date,
                new BigDecimal("3.50"),
                "  Sorted food\nfor distribution.  ");
    }

    HourClaimResponse submit(String token) {
        return service.submit(headers(token), request(org, null, LocalDate.of(2026, 11, 29)));
    }

    HourReviewResponse decide(String token, UUID claim, HourClaimStatus status) {
        return service.decide(headers(token), claim, new ReviewHourClaimRequest(status));
    }

    UUID event(UUID organization, Instant start, Instant end, String type) {
        return jdbc.queryForObject(
                "INSERT INTO public.events(organization_id,creator_id,title,description,event_start,event_end,location,registration_type,registration_url) VALUES (?,?,'Food event','Help',?,?,'Atlanta',?,?) RETURNING id",
                UUID.class,
                organization,
                owner,
                Timestamp.from(start),
                Timestamp.from(end),
                type,
                type.equals("EXTERNAL") ? "https://example.test/register" : null);
    }

    @Test
    void schemaTypesIndexesPrivilegesAndBackendAccess() {
        assertThat(
                        jdbc.queryForObject(
                                "SELECT relrowsecurity FROM pg_class WHERE oid='public.logged_hours'::regclass",
                                Boolean.class))
                .isTrue();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='logged_hours'",
                                Integer.class))
                .isEqualTo(11);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT numeric_precision FROM information_schema.columns WHERE table_name='logged_hours' AND column_name='hours'",
                                Integer.class))
                .isEqualTo(5);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT numeric_scale FROM information_schema.columns WHERE table_name='logged_hours' AND column_name='hours'",
                                Integer.class))
                .isEqualTo(2);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM pg_indexes WHERE tablename='logged_hours'",
                                Integer.class))
                .isEqualTo(5);
        for (String role : List.of("anon", "authenticated"))
            for (String privilege : List.of("SELECT", "INSERT", "UPDATE", "DELETE"))
                assertThat(
                                jdbc.queryForObject(
                                        "SELECT has_table_privilege(?, 'public.logged_hours', ?)",
                                        Boolean.class,
                                        role,
                                        privilege))
                        .isFalse();
        for (String privilege : List.of("SELECT", "INSERT", "UPDATE"))
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT has_table_privilege(current_user,'public.logged_hours',?)",
                                    Boolean.class,
                                    privilege))
                    .isTrue();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM pg_policies WHERE tablename='logged_hours'",
                                Integer.class))
                .isZero();
    }

    @Test
    void standaloneAuditHistoryAndDecisionLifecycle() {
        var claim = submit("volunteer");
        assertThat(claim.volunteerId()).isEqualTo(volunteer);
        assertThat(claim.status()).isEqualTo(HourClaimStatus.PENDING);
        assertThat(claim.submittedAt()).isEqualTo(NOW);
        assertThat(claim.verifiedBy()).isNull();
        assertThat(claim.decidedAt()).isNull();
        assertThat(claim.description()).isEqualTo("Sorted food\nfor distribution.");
        var result = decide("owner", claim.id(), HourClaimStatus.APPROVED).claim();
        assertThat(result.verifiedBy()).isEqualTo(owner);
        assertThat(result.decidedAt()).isEqualTo(NOW);
        assertThat(result.submittedAt()).isEqualTo(claim.submittedAt());
        assertThat(result.hours()).isEqualByComparingTo(claim.hours());
        assertThat(result.description()).isEqualTo(claim.description());
        assertThat(service.queue(headers("owner"), null, 0, 20).items()).isEmpty();
        assertThat(service.queue(headers("admin"), HourClaimStatus.APPROVED, 0, 20).items())
                .hasSize(1);
        assertThatThrownBy(() -> decide("admin", claim.id(), HourClaimStatus.DENIED))
                .isInstanceOfSatisfying(
                        HourClaimFailure.class, e -> assertThat(e.status()).isEqualTo(409));
        assertThat(service.mine(headers("volunteer"), null, 0, 20).items().getFirst())
                .isEqualTo(result);
        assertThat(service.mine(headers("other"), null, 0, 20).items()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"INTERNAL", "EXTERNAL"})
    void eligibleEventsWithoutRegistration(String type) {
        UUID event =
                event(
                        org,
                        Instant.parse("2026-11-28T23:00:00Z"),
                        Instant.parse("2026-11-30T00:00:00Z"),
                        type);
        var claim =
                service.submit(
                        headers("volunteer"), request(org, event, LocalDate.of(2026, 11, 29)));
        assertThat(claim.eventId()).isEqualTo(event);
        assertThat(claim.eventTitle()).isEqualTo("Food event");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM public.event_registrations", Integer.class))
                .isZero();
        assertThatThrownBy(
                        () ->
                                service.submit(
                                        headers("volunteer"),
                                        request(org, event, LocalDate.of(2026, 11, 30))))
                .isInstanceOf(HourClaimFailure.class);
        assertThatThrownBy(
                        () ->
                                service.submit(
                                        headers("volunteer"),
                                        request(otherOrg, event, LocalDate.of(2026, 11, 29))))
                .isInstanceOf(HourClaimFailure.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.logged_hours", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void invalidReferencesAndFutureEventsLeaveNoRecords() {
        assertThatThrownBy(
                        () ->
                                service.submit(
                                        headers("volunteer"),
                                        request(
                                                UUID.randomUUID(),
                                                null,
                                                LocalDate.of(2026, 11, 29))))
                .isInstanceOfSatisfying(
                        HourClaimFailure.class,
                        e -> assertThat(e.code()).isEqualTo("ORGANIZATION_NOT_FOUND"));
        assertThatThrownBy(
                        () ->
                                service.submit(
                                        headers("volunteer"),
                                        request(
                                                org,
                                                UUID.randomUUID(),
                                                LocalDate.of(2026, 11, 29))))
                .isInstanceOfSatisfying(
                        HourClaimFailure.class,
                        e -> assertThat(e.code()).isEqualTo("EVENT_NOT_FOUND"));
        UUID future = event(org, NOW.plusSeconds(1), NOW.plusSeconds(100), "INTERNAL");
        assertThatThrownBy(
                        () ->
                                service.submit(
                                        headers("volunteer"),
                                        request(org, future, LocalDate.of(2026, 11, 30))))
                .isInstanceOf(HourClaimFailure.class);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.logged_hours", Integer.class))
                .isZero();
    }

    @Test
    void reviewPermissionsSelfReviewAndHistoricalAccess() {
        var claim = submit("admin");
        assertThat(service.queue(headers("admin"), null, 0, 20).items().getFirst().canReview())
                .isFalse();
        assertThatThrownBy(() -> decide("admin", claim.id(), HourClaimStatus.APPROVED))
                .isInstanceOfSatisfying(
                        HourClaimFailure.class,
                        e -> assertThat(e.code()).isEqualTo("SELF_REVIEW_FORBIDDEN"));
        assertThatThrownBy(() -> decide("other-owner", claim.id(), HourClaimStatus.APPROVED))
                .isInstanceOfSatisfying(
                        HourClaimFailure.class,
                        e -> assertThat(e.code()).isEqualTo("HOUR_CLAIM_NOT_FOUND"));
        assertThatThrownBy(() -> decide("volunteer", claim.id(), HourClaimStatus.APPROVED))
                .isInstanceOf(OrganizationFailure.class);
        assertThat(decide("owner", claim.id(), HourClaimStatus.DENIED).claim().verifiedBy())
                .isEqualTo(owner);
        organizations.removeAdmin(headers("owner"), admin);
        assertThat(service.mine(headers("admin"), HourClaimStatus.DENIED, 0, 20).items())
                .hasSize(1);
        assertThatThrownBy(() -> service.queue(headers("admin"), null, 0, 20))
                .isInstanceOf(OrganizationFailure.class);
        var pending = submit("volunteer");
        assertThatThrownBy(() -> decide("admin", pending.id(), HourClaimStatus.APPROVED))
                .isInstanceOf(OrganizationFailure.class);
        assertThat(service.mine(headers("volunteer"), null, 0, 20).items().getFirst().status())
                .isEqualTo(HourClaimStatus.PENDING);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "hours=0",
                "hours=-1",
                "hours=24.01",
                "status='OTHER'",
                "description=' '",
                "description=repeat('a',2001)",
                "verified_by=volunteer_id",
                "updated_at=submitted_at",
                "status='APPROVED'",
                "status='DENIED'",
                "status='APPROVED',verified_by=volunteer_id,updated_at=submitted_at",
                "status='APPROVED',verified_by=(SELECT id FROM public.users WHERE first_name='owner'),updated_at=submitted_at-interval '1 second'",
                "volunteer_id='00000000-0000-0000-0000-000000000000'",
                "organization_id='00000000-0000-0000-0000-000000000000'",
                "event_id='00000000-0000-0000-0000-000000000000'",
                "verified_by='00000000-0000-0000-0000-000000000000'"
            })
    void databaseRejectsInvalidRecords(String update) {
        var claim = submit("volunteer");
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "UPDATE public.logged_hours SET " + update + " WHERE id=?",
                                        claim.id()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(service.mine(headers("volunteer"), null, 0, 20).items().getFirst().status())
                .isEqualTo(HourClaimStatus.PENDING);
    }

    @Test
    void deterministicPaginationFiltersAndRetention() {
        var a = submit("volunteer");
        var b = submit("volunteer");
        var c = submit("volunteer");
        submit("other");
        decide("admin", a.id(), HourClaimStatus.DENIED);
        assertThat(service.mine(headers("volunteer"), HourClaimStatus.PENDING, 0, 1).hasNext())
                .isTrue();
        var first =
                service.mine(headers("volunteer"), HourClaimStatus.PENDING, 0, 1)
                        .items()
                        .getFirst();
        var second =
                service.mine(headers("volunteer"), HourClaimStatus.PENDING, 1, 1)
                        .items()
                        .getFirst();
        assertThat(Set.of(first.id(), second.id())).containsExactlyInAnyOrder(b.id(), c.id());
        assertThat(service.mine(headers("volunteer"), HourClaimStatus.PENDING, 2, 1).hasNext())
                .isFalse();
        assertThat(service.queue(headers("other-owner"), null, 0, 20).items()).isEmpty();
        assertThatThrownBy(() -> jdbc.update("DELETE FROM public.users WHERE id=?", volunteer))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("DELETE FROM public.organizations WHERE id=?", org))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void concurrentApprovalAndDenialHaveOneWinner() throws Exception {
        var claim = submit("volunteer");
        var gate = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var a = pool.submit(() -> race(gate, "owner", claim.id(), HourClaimStatus.APPROVED));
            var b = pool.submit(() -> race(gate, "admin", claim.id(), HourClaimStatus.DENIED));
            var results = List.of(a.get(15, TimeUnit.SECONDS), b.get(15, TimeUnit.SECONDS));
            assertThat(results).containsExactlyInAnyOrder("success", "HOUR_CLAIM_ALREADY_DECIDED");
        }
        var finalRow = service.mine(headers("volunteer"), null, 0, 20).items().getFirst();
        assertThat(finalRow.verifiedBy())
                .isEqualTo(finalRow.status() == HourClaimStatus.APPROVED ? owner : admin);
        assertThat(finalRow.decidedAt()).isEqualTo(NOW);
    }

    String race(CyclicBarrier barrier, String token, UUID id, HourClaimStatus status)
            throws Exception {
        barrier.await(5, TimeUnit.SECONDS);
        try {
            decide(token, id, status);
            return "success";
        } catch (HourClaimFailure e) {
            return e.code();
        }
    }

    @Test
    void roleRemovalCommittedBeforePermissionLockBlocksReview() throws Exception {
        var claim = submit("volunteer");
        var removed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var reviewing = new CountDownLatch(1);
        // Pause after the initial profile lookup: prove the locked SQL recheck rejects a
        // now-revoked manager even when the transaction already observed the old association.
        doAnswer(
                        invocation -> {
                            reviewing.countDown();
                            await(release);
                            return invocation.callRealMethod();
                        })
                .when(rows)
                .lockManager(admin, org);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var removal =
                    pool.submit(
                            () ->
                                    new TransactionTemplate(transactions)
                                            .execute(
                                                    s -> {
                                                        jdbc.update(
                                                                "UPDATE public.users SET organization_id=NULL,organization_role=NULL WHERE id=?",
                                                                admin);
                                                        removed.countDown();
                                                        await(release);
                                                        return null;
                                                    }));
            assertThat(removed.await(5, TimeUnit.SECONDS)).isTrue();
            var review =
                    pool.submit(
                            () -> {
                                try {
                                    decide("admin", claim.id(), HourClaimStatus.APPROVED);
                                    return "success";
                                } catch (OrganizationFailure e) {
                                    return "forbidden";
                                }
                            });
            assertThat(reviewing.await(5, TimeUnit.SECONDS)).isTrue();
            // Commit removal while the decision is held immediately before its SQL recheck.
            // If the SQL recheck reaches the row first, it waits for removal's row lock;
            // either ordering must observe the committed removal before authorizing.
            release.countDown();
            removal.get(10, TimeUnit.SECONDS);
            assertThat(review.get(10, TimeUnit.SECONDS)).isEqualTo("forbidden");
        } finally {
            release.countDown();
        }
        assertThat(service.mine(headers("volunteer"), null, 0, 20).items().getFirst().status())
                .isEqualTo(HourClaimStatus.PENDING);
    }

    @Test
    void permissionLockBlocksRemovalUntilReviewCompletes() throws Exception {
        var claim = submit("volunteer");
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(
                        invocation -> {
                            locked.countDown();
                            await(release);
                            return invocation.callRealMethod();
                        })
                .when(rows)
                .lockClaim(claim.id(), org);
        try (var pool = Executors.newSingleThreadExecutor()) {
            var review = pool.submit(() -> decide("admin", claim.id(), HourClaimStatus.APPROVED));
            try {
                assertThat(locked.await(5, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(
                                () ->
                                        new TransactionTemplate(transactions)
                                                .executeWithoutResult(
                                                        s -> {
                                                            jdbc.execute(
                                                                    "SET LOCAL lock_timeout = '200ms'");
                                                            jdbc.update(
                                                                    "UPDATE public.users SET organization_id=NULL,organization_role=NULL WHERE id=?",
                                                                    admin);
                                                        }))
                        .isInstanceOfSatisfying(
                                org.springframework.dao.DataAccessException.class,
                                e ->
                                        assertThat(
                                                        ((java.sql.SQLException)
                                                                        e.getMostSpecificCause())
                                                                .getSQLState())
                                                .isEqualTo("55P03"));
            } finally {
                release.countDown();
            }
            assertThat(review.get(10, TimeUnit.SECONDS).claim().verifiedBy()).isEqualTo(admin);
        }
        organizations.removeAdmin(headers("owner"), admin);
        assertThat(service.mine(headers("volunteer"), null, 0, 20).items().getFirst().status())
                .isEqualTo(HourClaimStatus.APPROVED);
    }

    @Test
    void eventLockProtectsValidationAndInsertion() throws Exception {
        UUID event = event(org, NOW.minusSeconds(7200), NOW.minusSeconds(3600), "EXTERNAL");
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        doAnswer(
                        invocation -> {
                            locked.countDown();
                            await(release);
                            return invocation.callRealMethod();
                        })
                .when(rows)
                .insert(eq(volunteer), any(), any());
        try (var pool = Executors.newSingleThreadExecutor()) {
            var submission =
                    pool.submit(
                            () ->
                                    service.submit(
                                            headers("volunteer"),
                                            request(org, event, LocalDate.of(2026, 11, 30))));
            try {
                assertThat(locked.await(5, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(
                                () ->
                                        new TransactionTemplate(transactions)
                                                .executeWithoutResult(
                                                        s -> {
                                                            jdbc.execute(
                                                                    "SET LOCAL lock_timeout = '200ms'");
                                                            jdbc.update(
                                                                    "UPDATE public.events SET organization_id=? WHERE id=?",
                                                                    otherOrg,
                                                                    event);
                                                        }))
                        .isInstanceOfSatisfying(
                                org.springframework.dao.DataAccessException.class,
                                e ->
                                        assertThat(
                                                        ((java.sql.SQLException)
                                                                        e.getMostSpecificCause())
                                                                .getSQLState())
                                                .isEqualTo("55P03"));
            } finally {
                release.countDown();
            }
            assertThat(submission.get(10, TimeUnit.SECONDS).eventId()).isEqualTo(event);
        }
    }

    @Test
    void transactionRollbackPreservesPendingAndAudit() {
        var claim = submit("volunteer");
        new TransactionTemplate(transactions)
                .executeWithoutResult(
                        s -> {
                            decide("owner", claim.id(), HourClaimStatus.APPROVED);
                            s.setRollbackOnly();
                        });
        var row = service.mine(headers("volunteer"), null, 0, 20).items().getFirst();
        assertThat(row.status()).isEqualTo(HourClaimStatus.PENDING);
        assertThat(row.verifiedBy()).isNull();
        assertThat(row.decidedAt()).isNull();
    }

    @Test
    void profileSummariesCountAllApprovedHoursAndExposeOnlyAggregates() throws Exception {
        jdbc.update(
                "UPDATE public.organizations SET name = 'Park Stewards' WHERE id = ?", otherOrg);
        var date = LocalDate.of(2026, 11, 29);
        var handle = headers("volunteer");
        for (int i = 0; i < 21; i++) {
            var claim = submit("volunteer");
            decide("owner", claim.id(), HourClaimStatus.APPROVED);
        }
        for (String hours : List.of("0.10", "0.20")) {
            var claim =
                    service.submit(
                            handle,
                            new SubmitHourClaimRequest(
                                    otherOrg,
                                    null,
                                    date,
                                    new BigDecimal(hours),
                                    "Private evidence"));
            decide("other-owner", claim.id(), HourClaimStatus.APPROVED);
        }
        submit("volunteer");
        decide("owner", submit("volunteer").id(), HourClaimStatus.DENIED);
        decide("admin", submit("other").id(), HourClaimStatus.APPROVED);

        mvc.perform(
                        get("/api/users/" + volunteer + "/volunteer-hours")
                                .header("Authorization", "Bearer other"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$.totalHours").value(73.8))
                .andExpect(jsonPath("$.organizations.length()").value(2))
                .andExpect(jsonPath("$.organizations[0].length()").value(3))
                .andExpect(jsonPath("$.organizations[0].organizationId").value(org.toString()))
                .andExpect(jsonPath("$.organizations[0].organizationName").value("Food Bank"))
                .andExpect(jsonPath("$.organizations[0].hours").value(73.5))
                .andExpect(jsonPath("$.organizations[1].organizationId").value(otherOrg.toString()))
                .andExpect(jsonPath("$.organizations[1].hours").value(0.3));
        mvc.perform(
                        get("/api/organizations/" + org + "/volunteer-hours")
                                .header("Authorization", "Bearer volunteer"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$.totalHours").value(77.0));
        assertThat(service.volunteerHours(handle, admin).totalHours()).isEqualByComparingTo("0");
        assertThat(service.volunteerHours(handle, admin).organizations()).isEmpty();
        assertThat(service.organizationHours(handle, organization()).totalHours())
                .isEqualByComparingTo("0");

        for (String path : List.of("/api/users/", "/api/organizations/")) {
            mvc.perform(get(path + org + "/volunteer-hours")).andExpect(status().isUnauthorized());
            mvc.perform(
                            get(path + UUID.randomUUID() + "/volunteer-hours")
                                    .header("Authorization", "Bearer volunteer"))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void httpPrivacyAndReviewConflict() throws Exception {
        var claim = submit("volunteer");
        mvc.perform(get("/api/users/me/hours").header("Authorization", "Bearer other"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(
                        patch("/api/organizations/me/hours/" + claim.id() + "/decision")
                                .header("Authorization", "Bearer admin")
                                .contentType("application/json")
                                .content("{\"status\":\"DENIED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DENIED"))
                .andExpect(jsonPath("$.verifiedBy").value(admin.toString()))
                .andExpect(jsonPath("$.canReview").value(false))
                .andExpect(jsonPath("$.email").doesNotExist());
        mvc.perform(
                        patch("/api/organizations/me/hours/" + claim.id() + "/decision")
                                .header("Authorization", "Bearer owner")
                                .contentType("application/json")
                                .content("{\"status\":\"APPROVED\"}"))
                .andExpect(status().isConflict());
    }

    static void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS))
                throw new IllegalStateException("Synchronization timeout");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
