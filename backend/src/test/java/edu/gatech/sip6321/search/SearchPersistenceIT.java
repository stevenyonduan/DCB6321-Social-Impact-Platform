package edu.gatech.sip6321.search;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.OrganizationManagementMigrations;
import edu.gatech.sip6321.auth.SupabaseAuthClient;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import javax.sql.DataSource;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.*;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers
@ActiveProfiles("database")
@AutoConfigureMockMvc
@SpringBootTest(properties = "SIP_AUTH_ENABLED=true")
class SearchPersistenceIT {
    @SuppressWarnings("resource") // Lifecycle is owned by the Testcontainers extension.
    @Container
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17-alpine")
                    .withInitScript("account-test-bootstrap.sql");

    static final Instant NOW = Instant.parse("2027-01-01T00:00:00.123456Z");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("SIP_DB_URL", POSTGRES::getJdbcUrl);
        registry.add("SIP_DB_USERNAME", POSTGRES::getUsername);
        registry.add("SIP_DB_PASSWORD", POSTGRES::getPassword);
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired SearchRepository repository;
    @Autowired MockMvc mvc;
    @MockitoSpyBean JdbcClient client;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean Clock clock;
    UUID caller, org;

    @BeforeAll
    static void migrate(@Autowired DataSource source) throws Exception {
        try (var connection = source.getConnection();
                var statement = connection.createStatement()) {
            for (String file :
                    List.of(
                            "V001__create_users.sql",
                            "V002__create_organizations.sql",
                            "V003__create_events.sql"))
                statement.execute(Files.readString(Path.of("db/migrations", file)));
            OrganizationManagementMigrations.apply(source);
            for (String file :
                    List.of(
                            "V005__create_event_registrations.sql",
                            "V006__create_social_posts.sql",
                            "V007__create_interests.sql",
                            "V008__unified_social_feed_index.sql",
                            "V009__global_opportunities_index.sql",
                            "V010__create_follows.sql",
                            "V011__create_post_interests.sql"))
                statement.execute(Files.readString(Path.of("db/migrations", file)));
        }
    }

    @BeforeEach
    void setup() {
        jdbc.execute("TRUNCATE public.users, public.organizations CASCADE");
        jdbc.execute("DELETE FROM auth.users");
        caller = person("Viewer", "Member", null);
        org = organization("Organizer", null);
        when(auth.verifyAccessToken("member")).thenReturn(caller);
        when(clock.instant()).thenReturn(NOW.plusNanos(789));
        clearInvocations(client);
    }

    @Test
    void peopleRankNamesBeforeBiosAndExcludePrivateSignals() throws Exception {
        var exact = person("Park", "Cleanup", null);
        var partial = person("Saturday Park", "Cleanup", null);
        var bio = person("Helper", "Member", "park cleanup ".repeat(40));
        jdbc.update("UPDATE public.users SET email='park cleanup@example.test' WHERE id=?", caller);
        jdbc.update(
                "INSERT INTO public.user_interests SELECT ?,id FROM public.interests WHERE name='Food Access'",
                caller);
        jdbc.update(
                "UPDATE public.users SET organization_id=?,organization_role='ADMIN' WHERE id=?",
                org,
                exact);
        jdbc.update("INSERT INTO auth.users VALUES (?)", UUID.randomUUID());
        assertThat(people("park cleanup")).containsExactly(exact, partial, bio);
        assertThat(people("park")).containsExactly(exact, partial, bio);
        assertThat(people("cleanup")).containsExactly(exact, partial, bio);
        assertThat(people("food access")).isEmpty();
        assertThat(people("viewer")).containsExactly(caller);
        mvc.perform(
                        get("/api/search/people")
                                .param("q", " PARK \u00a0Cleanup ")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(exact.toString()))
                .andExpect(jsonPath("$.items[0].email").doesNotExist())
                .andExpect(jsonPath("$.items[0].organizationId").doesNotExist())
                .andExpect(jsonPath("$.items[0].organizationRole").doesNotExist());
    }

    @Test
    void organizationsUseNamesDescriptionsAndDeduplicatedInterests() {
        var exact = organization("Food Access", null);
        var partial = organization("Local Food Access Team", null);
        var description = organization("Description", "food access ".repeat(50));
        tag(org, "Food Access");
        tag(org, "Community Support");
        assertThat(organizations("food access")).containsExactly(exact, partial, description, org);
        assertThat(organizations("community support")).containsExactly(org);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT is_verified FROM public.organizations WHERE id=?",
                                Boolean.class,
                                exact))
                .isFalse();
        assertThat(organizations("organizer")).containsExactly(org);
    }

    @Test
    void opportunitiesRankBeforePagingAndUseStrictMicrosecondCutoff() throws Exception {
        var exact = event(org, "Park Cleanup", "", NOW.plusSeconds(5));
        var partial = event(org, "Saturday Park Cleanup", "", NOW.plusSeconds(2));
        var description =
                event(
                        organization("Other", null),
                        "Volunteer",
                        "park cleanup ".repeat(100),
                        NOW.plusSeconds(1));
        event(org, "Park Cleanup", "", NOW);
        event(org, "Park Cleanup", "", NOW.minusSeconds(1));
        event(org, "Unrelated", "", NOW.plusSeconds(10));
        assertThat(events("park cleanup", 0, 20)).containsExactly(exact, partial, description);
        for (int page = 0; page < 3; page++) {
            var slice = repository.opportunities("park cleanup", NOW, PageRequest.of(page, 1));
            assertThat(slice.getContent().getFirst().id())
                    .isEqualTo(List.of(exact, partial, description).get(page));
            assertThat(slice.hasNext()).isEqualTo(page < 2);
        }
        assertThat(events("park cleanup", 3, 1)).isEmpty();
        assertThat(events("venue-only", 0, 20)).isEmpty();
        var next = event(org, "Next Microsecond", "", NOW.plusNanos(1000));
        mvc.perform(
                        get("/api/search/opportunities")
                                .param("q", "next microsecond")
                                .header("Authorization", "Bearer member"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(next.toString()));
        jdbc.update(
                "UPDATE public.events SET registration_type='EXTERNAL',registration_url='https://example.test/register',image_url='private-ref' WHERE id=?",
                exact);
        var card =
                repository
                        .opportunities("park cleanup", NOW, PageRequest.of(0, 1))
                        .getContent()
                        .getFirst();
        assertThat(card.registrationUrl()).isEqualTo("https://example.test/register");
        assertThat(card.imageUrl()).isEqualTo("private-ref");
    }

    @Test
    void organizerInterestsAreGlobalAndDoNotDuplicateEvents() {
        tag(org, "Animal Welfare");
        tag(org, "Community Support");
        var event = event(org, "Help", "", NOW.plusSeconds(1));
        assertThat(events("animal welfare", 0, 20)).containsExactly(event);
        assertThat(events("community support", 0, 20)).containsExactly(event);
        assertThat(events("organizer", 0, 20)).isEmpty();
    }

    @Test
    void fullTextStemsAndStopWordsDoNotBlockLiteralNames() {
        var bio = person("Bio", "Member", "Volunteers are cleaning parks");
        assertThat(people("volunteer clean park")).containsExactly(bio);
        var stop = person("The", "And", null);
        assertThat(people("the and")).containsExactly(stop);
        assertThat(people("and the")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "%",
                "_",
                "O'Brien",
                "'; DROP TABLE public.users; --",
                "park & (cleanup)",
                "!!!"
            })
    void punctuationAndInjectionArePlainText(String text) {
        var id = organization(text, null);
        assertThat(organizations(SearchQuery.normalize(text))).contains(id);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.users", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void storedWhitespaceMatchesJavaUnicodeNormalization() {
        for (int cp : SearchQuery.WHITESPACE.codePoints().toArray()) {
            jdbc.update(
                    "UPDATE public.organizations SET name=? WHERE id=?",
                    "  Park" + Character.toString(cp) + "  Cleanup ",
                    org);
            assertThat(organizations("park cleanup")).containsExactly(org);
        }
    }

    @Test
    void uuidOrderingIsStableAndQueryCountIsConstant() {
        var low = UUID.fromString("00000000-0000-0000-0000-000000000001");
        var high = UUID.fromString("ffffffff-ffff-ffff-ffff-ffffffffffff");
        for (UUID id : List.of(high, low))
            jdbc.update("INSERT INTO public.organizations(id,name) VALUES (?,'Tie')", id);
        assertThat(organizations("tie")).containsExactly(low, high);
        clearInvocations(client);
        repository.organizations("tie", PageRequest.of(0, 1));
        assertThat(
                        mockingDetails(client).getInvocations().stream()
                                .filter(i -> i.getMethod().getName().equals("sql"))
                                .count())
                .isEqualTo(1);
        assertThat(repository.organizations("tie", PageRequest.of(0, 1)).hasNext()).isTrue();
        assertThat(repository.organizations("tie", PageRequest.of(1, 1)).hasNext()).isFalse();
    }

    @Test
    void searchDoesNotMutateRecordsOrBrowserAccess() {
        var before = jdbc.queryForList("SELECT * FROM public.users");
        people("viewer");
        organizations("organizer");
        events("none", 0, 20);
        assertThat(jdbc.queryForList("SELECT * FROM public.users")).isEqualTo(before);
        for (String table :
                List.of("users", "organizations", "events", "organization_interests", "interests"))
            for (String role : List.of("anon", "authenticated"))
                assertThat(
                                jdbc.queryForObject(
                                        "SELECT has_table_privilege(?, ?, 'SELECT, INSERT, UPDATE, DELETE')",
                                        Boolean.class,
                                        role,
                                        "public." + table))
                        .isFalse();
    }

    private UUID person(String first, String last, String bio) {
        var id = UUID.randomUUID();
        jdbc.update("INSERT INTO auth.users VALUES (?)", id);
        jdbc.update(
                "INSERT INTO public.users(id,email,role,first_name,last_name,bio) VALUES (?,?,'STANDARD',?,?,?)",
                id,
                id + "@example.test",
                first,
                last,
                bio);
        return id;
    }

    private UUID organization(String name, String description) {
        return jdbc.queryForObject(
                "INSERT INTO public.organizations(name,description) VALUES (?,?) RETURNING id",
                UUID.class,
                name,
                description);
    }

    private void tag(UUID organization, String name) {
        jdbc.update(
                "INSERT INTO public.organization_interests SELECT ?,id FROM public.interests WHERE name=?",
                organization,
                name);
    }

    private UUID event(UUID organization, String title, String description, Instant start) {
        return jdbc.queryForObject(
                "INSERT INTO public.events(organization_id,creator_id,title,description,event_start,event_end,location) VALUES (?,?,?,?,?,?,'venue-only') RETURNING id",
                UUID.class,
                organization,
                caller,
                title,
                description,
                Timestamp.from(start),
                Timestamp.from(start.plusSeconds(3600)));
    }

    private List<UUID> people(String query) {
        return repository.people(query, PageRequest.of(0, 100)).getContent().stream()
                .map(p -> p.id())
                .toList();
    }

    private List<UUID> organizations(String query) {
        return repository.organizations(query, PageRequest.of(0, 100)).getContent().stream()
                .map(o -> o.id())
                .toList();
    }

    private List<UUID> events(String query, int page, int size) {
        return repository
                .opportunities(query, NOW, PageRequest.of(page, size))
                .getContent()
                .stream()
                .map(e -> e.id())
                .toList();
    }
}
