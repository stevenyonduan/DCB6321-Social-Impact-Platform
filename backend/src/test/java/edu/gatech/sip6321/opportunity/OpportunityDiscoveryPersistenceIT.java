package edu.gatech.sip6321.opportunity;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.OrganizationManagementMigrations;
import edu.gatech.sip6321.auth.SupabaseAuthClient;
import jakarta.persistence.EntityManagerFactory;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.*;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@ActiveProfiles("database")
@AutoConfigureMockMvc
@SpringBootTest(
        properties = {
            "SIP_AUTH_ENABLED=true",
            "spring.jpa.properties.hibernate.generate_statistics=true"
        })
class OpportunityDiscoveryPersistenceIT {
    @Container
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17-alpine")
                    .withInitScript("account-test-bootstrap.sql");

    static final Instant NOW = OpportunityServiceTest.NOW;
    static final UUID FIRST = UUID.fromString("28c47059-08bf-421b-843e-4ce33c79b665");
    static final UUID SECOND = UUID.fromString("96c3fda8-27c1-4da5-8a8b-c82e5e42b123");
    static final String ROUTE = "/api/opportunities";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("SIP_DB_URL", POSTGRES::getJdbcUrl);
        registry.add("SIP_DB_USERNAME", POSTGRES::getUsername);
        registry.add("SIP_DB_PASSWORD", POSTGRES::getPassword);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired EntityManagerFactory entityManagerFactory;
    @MockitoSpyBean JdbcClient jdbcClient;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean Clock clock;
    UUID orgA, orgB, orgC, creator, volunteer;

    @BeforeAll
    static void migrate(@Autowired DataSource source) throws Exception {
        try (var connection = source.getConnection();
                var statement = connection.createStatement()) {
            for (String name :
                    List.of(
                            "V001__create_users.sql",
                            "V002__create_organizations.sql",
                            "V003__create_events.sql"))
                statement.execute(Files.readString(Path.of("db/migrations", name)));
            OrganizationManagementMigrations.apply(source);
            for (String name :
                    List.of(
                            "V005__create_event_registrations.sql",
                            "V006__create_social_posts.sql",
                            "V007__create_interests.sql",
                            "V008__unified_social_feed_index.sql",
                            "V009__global_opportunities_index.sql",
                            "V010__create_follows.sql"))
                statement.execute(Files.readString(Path.of("db/migrations", name)));
        }
    }

    @BeforeEach
    void setup() {
        when(clock.instant()).thenReturn(NOW);
        for (String table :
                List.of(
                        "organization_follows",
                        "organization_interests",
                        "user_interests",
                        "events",
                        "users",
                        "organizations")) jdbc.update("DELETE FROM public." + table);
        jdbc.update("DELETE FROM auth.users");
        orgA = organization("A");
        orgB = organization("B");
        orgC = organization("No interests");
        creator = account();
        volunteer = account();
        when(auth.verifyAccessToken("volunteer")).thenReturn(volunteer);
        jdbc.update(
                "INSERT INTO public.organization_interests VALUES (?,?), (?,?), (?,?)",
                orgA,
                FIRST,
                orgA,
                SECOND,
                orgB,
                SECOND);
        // Personal interests must never control organizer filtering.
        jdbc.update("INSERT INTO public.user_interests VALUES (?,?)", volunteer, FIRST);
    }

    @Test
    void listsAcrossOrganizationsForVolunteerWithoutMembershipAndPreservesScopedApi()
            throws Exception {
        var a = event(orgA, "2027-01-16T12:00:00Z");
        var b = event(orgB, "2027-01-17T12:00:00Z");
        var c = event(orgC, "2027-01-18T12:00:00Z");
        jdbc.update(
                "UPDATE public.events SET registration_type='EXTERNAL', registration_url='https://example.test/register', image_url='https://example.test/photo.png' WHERE id=?",
                b);
        var result = list("");
        assertThat(ids(result)).containsExactly(a, b, c);
        var card = result.get("items").get(1);
        assertThat(card.propertyNames())
                .containsExactlyInAnyOrder(
                        "id",
                        "organizationId",
                        "organizationName",
                        "title",
                        "description",
                        "imageUrl",
                        "eventStart",
                        "eventEnd",
                        "location",
                        "registrationType",
                        "registrationUrl");
        assertThat(card.get("organizationName").asString()).isEqualTo("B");
        assertThat(card.get("registrationType").asString()).isEqualTo("EXTERNAL");
        assertThat(card.get("registrationUrl").asString())
                .isEqualTo("https://example.test/register");
        assertThat(card.get("imageUrl").asString()).isEqualTo("https://example.test/photo.png");
        assertThat(result.get("items").get(0).get("registrationUrl").isNull()).isTrue();
        mvc.perform(
                        get("/api/organizations/" + orgA + "/opportunities")
                                .header("Authorization", "Bearer volunteer"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(a.toString()))
                .andExpect(jsonPath("$.items[0].creatorId").value(creator.toString()));
        assertThat(
                        jdbc.queryForMap(
                                "SELECT organization_id, organization_role FROM public.users WHERE id=?",
                                volunteer))
                .containsEntry("organization_id", null)
                .containsEntry("organization_role", null);
    }

    @Test
    void recommendedSortPromotesFollowedOrInterestMatchedOrganizationsBeforePaging()
            throws Exception {
        var general = event(orgC, "2027-01-14T12:00:00Z");
        var interestMatch = event(orgA, "2027-01-16T12:00:00Z");
        var followed = event(orgB, "2027-01-15T12:00:00Z");
        jdbc.update(
                "INSERT INTO public.organization_follows(follower_user_id,organization_id) VALUES (?,?),(?,?),(?,?)",
                volunteer,
                orgA,
                volunteer,
                orgB,
                creator,
                orgC);
        assertThat(ids(list(""))).containsExactly(general, followed, interestMatch);
        assertThat(ids(list("sort=soonest"))).containsExactly(general, followed, interestMatch);
        assertThat(ids(list("sort=recommended&size=1&page=0"))).containsExactly(followed);
        assertThat(ids(list("sort=recommended&size=1&page=1"))).containsExactly(interestMatch);
        assertThat(ids(list("sort=recommended&size=1&page=2"))).containsExactly(general);
        assertThat(ids(list("sort=recommended&startDate=2027-01-15&interestIds=" + FIRST)))
                .containsExactly(interestMatch);
        assertThat(queryCounts("sort=recommended&size=100")[0]).isEqualTo(1);

        jdbc.update("DELETE FROM public.organization_follows WHERE follower_user_id=?", volunteer);
        assertThat(ids(list("sort=recommended"))).containsExactly(interestMatch, general, followed);
        jdbc.update("DELETE FROM public.user_interests WHERE user_id=?", volunteer);
        assertThat(ids(list("sort=recommended"))).containsExactly(general, followed, interestMatch);
    }

    @Test
    void excludesPastAndExactCutoffButIncludesNextRepresentableMicrosecond() throws Exception {
        event(orgA, NOW.minusSeconds(1).toString());
        event(orgB, NOW.truncatedTo(ChronoUnit.MICROS).toString());
        var next = event(orgC, "2027-01-01T00:00:00.123457Z");
        assertThat(ids(list(""))).containsExactly(next);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.events", Integer.class))
                .isEqualTo(3);
    }

    static Stream<Arguments> dates() {
        return Stream.of(
                Arguments.of("startDate=2027-01-16", List.of(1, 2, 3)),
                Arguments.of("endDate=2027-01-17", List.of(0, 1, 2)),
                Arguments.of("startDate=2027-01-16&endDate=2027-01-17", List.of(1, 2)),
                Arguments.of("startDate=2027-01-16&endDate=2027-01-16", List.of(1)),
                Arguments.of("startDate=2026-01-01&endDate=2026-12-31", List.of()),
                Arguments.of("startDate=2028-01-01", List.of()));
    }

    @ParameterizedTest
    @MethodSource("dates")
    void filtersStartDatesWithInclusiveUtcBoundaries(String query, List<Integer> expected)
            throws Exception {
        var all =
                List.of(
                        event(orgA, "2027-01-15T23:59:59.999999Z"),
                        event(orgB, "2027-01-16T00:00:00Z"),
                        event(orgA, "2027-01-17T23:59:59.999999Z"),
                        event(orgC, "2027-01-18T00:00:00Z"));
        var result = list(query);
        assertThat(ids(result)).containsExactlyElementsOf(expected.stream().map(all::get).toList());
        assertThat(result.get("hasNext").asBoolean()).isFalse();
    }

    @Test
    void interestMatchingUsesAnyOrganizerTagWithoutDuplicatesOrPersonalSelections()
            throws Exception {
        var a = event(orgA, "2027-01-16T12:00:00Z");
        var b = event(orgB, "2027-01-17T12:00:00Z");
        var c = event(orgC, "2027-01-18T12:00:00Z");
        assertThat(ids(list(""))).containsExactly(a, b, c);
        assertThat(ids(list("interestIds=" + FIRST))).containsExactly(a);
        assertThat(ids(list("interestIds=" + SECOND))).containsExactly(a, b);
        var firstPage = list("interestIds=" + SECOND + "&size=1&page=0");
        assertThat(ids(firstPage)).containsExactly(a);
        assertThat(firstPage.get("hasNext").asBoolean()).isTrue();
        var finalPage = list("interestIds=" + SECOND + "&size=1&page=1");
        assertThat(ids(finalPage)).containsExactly(b);
        assertThat(finalPage.get("hasNext").asBoolean()).isFalse();
        assertThat(ids(list("interestIds=" + FIRST + "," + SECOND + "," + FIRST)))
                .containsExactly(a, b);
        jdbc.update("DELETE FROM public.organization_interests");
        assertThat(ids(list("interestIds=" + FIRST))).isEmpty();
    }

    @Test
    void combinesFiltersBeforePaginationAndSortsTiesByPostgresUuidOrder() throws Exception {
        event(orgC, "2027-01-16T00:00:00Z");
        event(orgA, "2027-01-15T23:59:59.999999Z");
        event(orgB, "2027-01-18T00:00:00Z");
        var expected =
                List.of(
                        UUID.fromString("00000000-0000-0000-0000-000000000001"),
                        UUID.fromString("7fffffff-ffff-ffff-ffff-ffffffffffff"),
                        UUID.fromString("80000000-0000-0000-0000-000000000000"),
                        UUID.fromString("ffffffff-ffff-ffff-ffff-ffffffffffff"));
        for (int i : List.of(3, 1, 2, 0))
            event(expected.get(i), i % 2 == 0 ? orgA : orgB, Instant.parse("2027-01-16T12:00:00Z"));
        var later = event(orgB, "2027-01-17T23:59:59.999999Z");
        var query =
                "startDate=2027-01-16&endDate=2027-01-17&interestIds="
                        + FIRST
                        + ","
                        + SECOND
                        + "&size=2&page=";
        var actual = new ArrayList<UUID>();
        for (int page = 0; page < 3; page++) {
            var result = list(query + page);
            actual.addAll(ids(result));
            assertThat(result.get("hasNext").asBoolean()).isEqualTo(page < 2);
            assertThat(result.get("page").asInt()).isEqualTo(page);
            assertThat(result.get("size").asInt()).isEqualTo(2);
            assertThat(ids(result)).hasSize(page < 2 ? 2 : 1);
        }
        assertThat(actual)
                .containsExactly(
                        expected.get(0), expected.get(1), expected.get(2), expected.get(3), later);
        assertThat(ids(list(query + "3"))).isEmpty();
        var empty = list("startDate=2028-01-01&interestIds=" + FIRST + "&size=1");
        assertThat(ids(empty)).isEmpty();
        assertThat(empty.get("hasNext").asBoolean()).isFalse();
    }

    @Test
    void validatesUnknownCatalogIdsBeforeListing() throws Exception {
        mvc.perform(
                        get(ROUTE)
                                .header("Authorization", "Bearer volunteer")
                                .param("interestIds", FIRST + "," + UUID.randomUUID()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UNKNOWN_INTEREST"));
    }

    @Test
    void queryCountStaysConstantAsPageAndEventCountGrow() throws Exception {
        event(orgA, "2027-01-16T12:00:00Z");
        var small = queryCounts("interestIds=" + FIRST + "&size=1");
        for (int i = 0; i < 25; i++) event(orgB, "2027-01-17T12:00:00Z");
        var large = queryCounts("interestIds=" + FIRST + "," + SECOND + "&size=100");
        assertThat(large).containsExactly(small);
        assertThat(large[0]).isEqualTo(2); // One catalog validation plus one joined Slice query.
        assertThat(large[1]).isEqualTo(1); // The provisioned account lookup through JPA.
        assertThat(queryCounts("size=100")[0]).isEqualTo(1);
    }

    @Test
    void migrationAddsGlobalIndexWithoutChangingBrowserAccess() {
        assertThat(
                        jdbc.queryForObject(
                                "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='events_start_id_idx'",
                                String.class))
                .contains("(event_start, id)");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT relrowsecurity FROM pg_class WHERE oid='public.events'::regclass",
                                Boolean.class))
                .isTrue();
        for (String role : List.of("anon", "authenticated"))
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT has_table_privilege(?, 'public.events', 'SELECT, INSERT, UPDATE, DELETE')",
                                    Boolean.class,
                                    role))
                    .isFalse();
    }

    private long[] queryCounts(String query) throws Exception {
        clearInvocations(jdbcClient);
        var statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        list(query);
        return new long[] {
            mockingDetails(jdbcClient).getInvocations().stream()
                    .filter(call -> call.getMethod().getName().equals("sql"))
                    .count(),
            statistics.getPrepareStatementCount()
        };
    }

    private JsonNode list(String query) throws Exception {
        var result =
                mvc.perform(
                                get(ROUTE + (query.isEmpty() ? "" : "?" + query))
                                        .header("Authorization", "Bearer volunteer"))
                        .andExpect(status().isOk())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andReturn();
        return json.readTree(result.getResponse().getContentAsString());
    }

    private List<UUID> ids(JsonNode result) {
        return result.get("items")
                .valueStream()
                .map(item -> UUID.fromString(item.get("id").asString()))
                .toList();
    }

    private UUID organization(String name) {
        return jdbc.queryForObject(
                "INSERT INTO public.organizations(name) VALUES (?) RETURNING id", UUID.class, name);
    }

    private UUID account() {
        var id = UUID.randomUUID();
        jdbc.update("INSERT INTO auth.users VALUES (?)", id);
        jdbc.update(
                "INSERT INTO public.users(id,email,role,first_name,last_name) VALUES (?,?,'STANDARD','First','Last')",
                id,
                id + "@example.test");
        return id;
    }

    private UUID event(UUID org, String start) {
        var id = UUID.randomUUID();
        event(id, org, Instant.parse(start));
        return id;
    }

    private void event(UUID id, UUID org, Instant start) {
        jdbc.update(
                """
                INSERT INTO public.events(id,organization_id,creator_id,title,description,event_start,event_end,location)
                VALUES (?,?,?,'Cleanup','Help the park',?,?,'Atlanta')
                """,
                id,
                org,
                creator,
                Timestamp.from(start),
                Timestamp.from(start.plusSeconds(3600)));
    }
}
