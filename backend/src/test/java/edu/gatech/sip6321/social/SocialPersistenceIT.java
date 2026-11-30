package edu.gatech.sip6321.social;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.OrganizationManagementMigrations;
import edu.gatech.sip6321.auth.SupabaseAuthClient;
import edu.gatech.sip6321.organization.OrganizationFailure;
import java.nio.file.*;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import javax.sql.DataSource;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.FileSystemResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.context.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Testcontainers
@ActiveProfiles("database")
@AutoConfigureMockMvc
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "SIP_AUTH_ENABLED=true",
            "spring.jpa.properties.hibernate.generate_statistics=true"
        })
class SocialPersistenceIT {
    @org.springframework.beans.factory.annotation.Value("${local.server.port}")
    int port;

    java.net.http.HttpResponse<String> uploadHttp(byte[] image, boolean chunked) throws Exception {
        var bytes = new java.io.ByteArrayOutputStream();
        bytes.write(
                ("--sip-boundary\r\nContent-Disposition: form-data; name=\"image\"; filename=\"test.png\"\r\nContent-Type: image/png\r\n\r\n")
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        bytes.write(image);
        bytes.write("\r\n--sip-boundary--\r\n".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        byte[] body = bytes.toByteArray();
        var publisher =
                chunked
                        ? java.net.http.HttpRequest.BodyPublishers.ofInputStream(
                                () -> new java.io.ByteArrayInputStream(body))
                        : java.net.http.HttpRequest.BodyPublishers.ofByteArray(body);
        try (var client = java.net.http.HttpClient.newHttpClient()) {
            return client.send(
                    java.net.http.HttpRequest.newBuilder(
                                    java.net.URI.create("http://127.0.0.1:" + port + "/api/posts"))
                            .header("Authorization", "Bearer first")
                            .header("Content-Type", "multipart/form-data; boundary=sip-boundary")
                            .POST(publisher)
                            .build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
        }
    }

    @Test
    void realServletAcceptsInclusiveLimitAndRejectsOversizeIncludingChunked() throws Exception {
        byte[] valid =
                java.util.Arrays.copyOf(ValidatedImageTest.bytes("png"), ValidatedImage.MAX_BYTES);
        assertThat(uploadHttp(valid, false).statusCode()).isEqualTo(201);
        for (boolean chunked : List.of(false, true)) {
            var response = uploadHttp(java.util.Arrays.copyOf(valid, valid.length + 1), chunked);
            assertThat(response.statusCode()).isEqualTo(413);
            assertThat(response.body())
                    .contains("REQUEST_TOO_LARGE")
                    .doesNotContain("Exception", "Tomcat", "5242880");
            assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
        }
    }

    // The JUnit Testcontainers extension owns and closes this shared container.
    @SuppressWarnings("resource")
    @Container
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("postgres:17-alpine")
                    .withInitScript("account-test-bootstrap.sql");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry r) {
        r.add("SIP_DB_URL", POSTGRES::getJdbcUrl);
        r.add("SIP_DB_USERNAME", POSTGRES::getUsername);
        r.add("SIP_DB_PASSWORD", POSTGRES::getPassword);
    }

    @Autowired jakarta.persistence.EntityManagerFactory entityManagerFactory;
    @Autowired DataSource source;
    @Autowired SocialService social;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired PlatformTransactionManager transactions;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean PostImageStorage storage;
    JdbcTemplate jdbc;
    UUID user, other;

    static List<String> h(String token) {
        return List.of("Bearer " + token);
    }

    @BeforeAll
    static void migrate(@Autowired DataSource source) throws Exception {
        new ResourceDatabasePopulator(
                        new FileSystemResource("db/migrations/V001__create_users.sql"),
                        new FileSystemResource("db/migrations/V002__create_organizations.sql"),
                        new FileSystemResource("db/migrations/V003__create_events.sql"))
                .execute(source);
        OrganizationManagementMigrations.apply(source);
        try (var c = source.getConnection();
                var s = c.createStatement()) {
            s.execute(
                    Files.readString(
                            Path.of("db/migrations/V005__create_event_registrations.sql")));
            var jdbc = new JdbcTemplate(source);
            UUID existing = UUID.randomUUID();
            jdbc.update("INSERT INTO auth.users VALUES (?)", existing);
            jdbc.update(
                    "INSERT INTO public.users(id,email,role,first_name,last_name) VALUES (?,'before-social@example.test','ADMIN','Existing','Account')",
                    existing);
            var before = jdbc.queryForList("SELECT * FROM public.users");
            for (String migration :
                    List.of(
                            "V006__create_social_posts.sql",
                            "V007__create_interests.sql",
                            "V008__unified_social_feed_index.sql",
                            "V009__global_opportunities_index.sql",
                            "V010__create_follows.sql",
                            "V011__create_post_interests.sql"))
                s.execute(Files.readString(Path.of("db/migrations", migration)));
            assertThat(jdbc.queryForList("SELECT * FROM public.users")).isEqualTo(before);
        }
    }

    @BeforeEach
    void setup() {
        jdbc = new JdbcTemplate(source);
        jdbc.execute("TRUNCATE public.posts CASCADE");
        user = account("first");
        other = account("second");
        when(storage.upload(any())).thenAnswer(inv -> "bucket/posts/" + UUID.randomUUID() + ".png");
    }

    UUID account(String token) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO auth.users VALUES (?)", id);
        jdbc.update(
                "INSERT INTO public.users(id,email,role,first_name,last_name) VALUES (?,?,'STANDARD','First','Last')",
                id,
                id + "@example.test");
        when(auth.verifyAccessToken(token)).thenReturn(id);
        return id;
    }

    PostResponse create(String text) {
        return social.create(h("first"), text, null);
    }

    String path(UUID id) {
        return "/api/posts/" + id;
    }

    @Test
    void completeTextPostInteractionCommentAndSavedFlow() throws Exception {
        var p = create("Food bank");
        assertThat(p.authorId()).isEqualTo(user);
        assertThat(p.organizationId()).isNull();
        assertThat(p.createdAt()).isEqualTo(p.updatedAt());
        for (String type : List.of("LIKE", "SAVE"))
            for (int i = 0; i < 2; i++) social.interaction(h("second"), p.id(), type, true);
        var c = social.comment(h("second"), p.id(), "Thank you");
        var read = social.get(h("second"), p.id());
        assertThat(read.likeCount()).isEqualTo(1);
        assertThat(read.commentCount()).isEqualTo(1);
        assertThat(read.liked()).isTrue();
        assertThat(read.saved()).isTrue();
        assertThat(social.get(h("first"), p.id()).saved()).isFalse();
        assertThat(social.feed(h("first"), 0, 20, true).items()).isEmpty();
        assertThat(social.feed(h("second"), 0, 20, true).items()).hasSize(1);
        assertThat(social.comments(h("first"), p.id(), 0, 20).items()).containsExactly(c);
        var edited = social.patch(h("first"), p.id(), true, "Edited");
        assertThat(edited.updatedAt()).isAfter(p.updatedAt());
        assertThat(edited.createdAt()).isEqualTo(p.createdAt());
        assertThat(social.patch(h("first"), p.id(), false, null).textContent()).isEqualTo("Edited");
        assertThatThrownBy(() -> social.patch(h("first"), p.id(), true, null))
                .isInstanceOf(SocialFailure.class);
        assertThat(social.get(h("first"), p.id()).textContent()).isEqualTo("Edited");
        for (String type : List.of("LIKE", "SAVE"))
            for (int i = 0; i < 2; i++) social.interaction(h("second"), p.id(), type, false);
        assertThat(social.get(h("second"), p.id()).likeCount()).isZero();
        social.interaction(h("second"), p.id(), "SAVE", true);
        social.delete(h("first"), p.id());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.post_comments", Integer.class))
                .isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM public.post_interactions", Integer.class))
                .isZero();
        assertThat(social.feed(h("second"), 0, 20, true).items()).isEmpty();
        mvc.perform(get(path(p.id())).header("Authorization", "Bearer second"))
                .andExpect(status().isNotFound());
    }

    @Test
    void ownerAdminAndGlobalRolesRetainPersonalVolunteerAccess() {
        for (String global : List.of("STANDARD", "ADMIN", "ORGANIZATION")) {
            jdbc.update("UPDATE public.users SET role=? WHERE id=?", global, user);
            assertThat(create("Personal").organizationId()).isNull();
        }
        UUID org =
                jdbc.queryForObject(
                        "INSERT INTO public.organizations(name) VALUES ('Group') RETURNING id",
                        UUID.class);
        for (String role : List.of("OWNER", "ADMIN")) {
            jdbc.update(
                    "UPDATE public.users SET organization_id=?,organization_role=? WHERE id=?",
                    org,
                    role,
                    user);
            var p = create("Still personal");
            assertThat(p.organizationId()).isNull();
            social.delete(h("first"), p.id());
        }
    }

    @Test
    void ownershipAndCommentPathCannotBeSpoofed() throws Exception {
        var p = create("A");
        var b = create("B");
        var c = social.comment(h("second"), b.id(), "Comment");
        for (var request :
                List.of(
                        patch(path(p.id()))
                                .contentType("application/json")
                                .content("{\"textContent\":\"x\"}"),
                        delete(path(p.id()))))
            mvc.perform(request.header("Authorization", "Bearer second"))
                    .andExpect(status().isForbidden());
        mvc.perform(
                        delete(path(p.id()) + "/comments/" + c.id())
                                .header("Authorization", "Bearer second"))
                .andExpect(status().isNotFound());
        mvc.perform(
                        delete(path(b.id()) + "/comments/" + c.id())
                                .header("Authorization", "Bearer first"))
                .andExpect(status().isNoContent());
        assertThat(social.comments(h("first"), b.id(), 0, 20).items()).isEmpty();
        assertThat(social.get(h("first"), b.id()).commentCount()).isZero();
        assertThatThrownBy(() -> social.comment(h("first"), UUID.randomUUID(), "Hi"))
                .isInstanceOf(SocialFailure.class);
    }

    @Test
    void imageOnlyMultimediaReplacementRemovalAndTextOnlyDuringStorageOutage() throws Exception {
        var image = social.create(h("first"), null, ValidatedImageTest.file("png"));
        assertThat(image.textContent()).isNull();
        assertThat(image.imageReference()).startsWith("bucket/posts/");
        assertThatThrownBy(() -> social.image(h("first"), image.id(), null, true))
                .isInstanceOf(SocialFailure.class);
        mvc.perform(
                        multipart(path(image.id()) + "/image")
                                .file(ValidatedImageTest.file("jpg"))
                                .with(
                                        r -> {
                                            r.setMethod("PUT");
                                            return r;
                                        })
                                .header("Authorization", "Bearer second"))
                .andExpect(status().isForbidden());
        var replaced = social.image(h("first"), image.id(), ValidatedImageTest.file("jpg"), false);
        assertThat(replaced.imageReference()).isNotEqualTo(image.imageReference());
        verify(storage).delete(image.imageReference());
        social.patch(h("first"), image.id(), true, "Caption");
        var removed = social.image(h("first"), image.id(), null, true);
        assertThat(removed.imageReference()).isNull();
        assertThat(removed.textContent()).isEqualTo("Caption");
        assertThat(social.create(h("first"), "Both", ValidatedImageTest.file("png")).textContent())
                .isEqualTo("Both");
        when(storage.upload(any())).thenThrow(SocialFailure.storage());
        assertThat(create("Storage independent").textContent()).isEqualTo("Storage independent");
    }

    @Test
    void databaseFailureAndOuterTransactionRollbackCompensateUpload() throws Exception {
        jdbc.execute(
                "CREATE FUNCTION public.reject_social() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private SQL' USING ERRCODE='23514'; END $$");
        jdbc.execute(
                "CREATE TRIGGER reject_social AFTER INSERT ON public.posts FOR EACH ROW EXECUTE FUNCTION public.reject_social()");
        when(storage.upload(any())).thenReturn("bucket/posts/new.png");
        try {
            mvc.perform(
                            multipart("/api/posts")
                                    .file(ValidatedImageTest.file("png"))
                                    .header("Authorization", "Bearer first"))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.code").value("SOCIAL_UNAVAILABLE"));
            verify(storage).delete("bucket/posts/new.png");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM public.posts", Integer.class))
                    .isZero();
        } finally {
            jdbc.execute("DROP TRIGGER reject_social ON public.posts");
            jdbc.execute("DROP FUNCTION public.reject_social()");
        }
        clearInvocations(storage);
        new TransactionTemplate(transactions)
                .executeWithoutResult(
                        status -> {
                            try {
                                social.create(h("first"), null, ValidatedImageTest.file("png"));
                                status.setRollbackOnly();
                            } catch (Exception e) {
                                throw new RuntimeException(e);
                            }
                        });
        verify(storage).delete("bucket/posts/new.png");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.posts", Integer.class))
                .isZero();
    }

    @Test
    void stableSqlPaginationAndCallerSpecificSavedOrdering() {
        for (int i = 0; i < 5; i++) {
            var p = create("Post " + i);
            social.interaction(h("first"), p.id(), "SAVE", true);
            social.comment(h("first"), p.id(), "Comment");
        }
        jdbc.update(
                "UPDATE public.posts SET created_at=?",
                Timestamp.from(Instant.parse("2026-01-01T00:00:00Z")));
        var expected =
                jdbc.queryForList(
                        "SELECT id FROM public.posts ORDER BY created_at DESC,id DESC", UUID.class);
        var actual = new ArrayList<UUID>();
        for (int page = 0; page < 3; page++) {
            var slice = social.feed(h("first"), page, 2, false);
            actual.addAll(slice.items().stream().map(PostResponse::id).toList());
            assertThat(slice.hasNext()).isEqualTo(page < 2);
        }
        assertThat(actual).containsExactlyElementsOf(expected);
        jdbc.execute("UPDATE public.post_interactions SET created_at='2026-01-01'");
        actual.clear();
        for (int page = 0; page < 3; page++)
            actual.addAll(
                    social.feed(h("first"), page, 2, true).items().stream()
                            .map(PostResponse::id)
                            .toList());
        assertThat(actual).containsExactlyElementsOf(expected);
        var p = create("Many comments");
        for (int i = 0; i < 5; i++) social.comment(h("first"), p.id(), "C" + i);
        jdbc.execute("UPDATE public.post_comments SET created_at='2026-01-01'");
        var commentIds =
                jdbc.queryForList(
                        "SELECT id FROM public.post_comments WHERE post_id=? ORDER BY created_at,id",
                        UUID.class,
                        p.id());
        actual.clear();
        for (int page = 0; page < 3; page++)
            actual.addAll(
                    social.comments(h("second"), p.id(), page, 2).items().stream()
                            .map(PostComment.CommentResponse::id)
                            .toList());
        assertThat(actual).containsExactlyElementsOf(commentIds);
    }

    @Test
    void concurrentInteractionsAreIdempotentAndCoexist() throws Exception {
        var p = create("Race");
        var barrier = new CyclicBarrier(4);
        try (var pool = Executors.newFixedThreadPool(4)) {
            var futures = new ArrayList<Future<?>>();
            for (int i = 0; i < 4; i++) {
                final String type = i % 2 == 0 ? "LIKE" : "SAVE";
                futures.add(
                        pool.submit(
                                () -> {
                                    barrier.await(10, TimeUnit.SECONDS);
                                    social.interaction(h("first"), p.id(), type, true);
                                    return null;
                                }));
            }
            for (var f : futures) f.get(20, TimeUnit.SECONDS);
        }
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM public.post_interactions", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void deletionRacingWithChildWritesLeavesNoOrphans() throws Exception {
        var p = create("Concurrent delete");
        var barrier = new CyclicBarrier(3);
        try (var pool = Executors.newFixedThreadPool(3)) {
            var delete =
                    pool.submit(
                            () -> {
                                barrier.await(10, TimeUnit.SECONDS);
                                social.delete(h("first"), p.id());
                                return null;
                            });
            var like =
                    pool.submit(
                            () -> {
                                barrier.await(10, TimeUnit.SECONDS);
                                try {
                                    social.interaction(h("second"), p.id(), "LIKE", true);
                                } catch (SocialFailure f) {
                                    assertThat(f.code()).isEqualTo("POST_NOT_FOUND");
                                }
                                return null;
                            });
            var comment =
                    pool.submit(
                            () -> {
                                barrier.await(10, TimeUnit.SECONDS);
                                try {
                                    social.comment(h("second"), p.id(), "Race");
                                } catch (SocialFailure f) {
                                    assertThat(f.code()).isEqualTo("POST_NOT_FOUND");
                                }
                                return null;
                            });
            for (var f : List.of(delete, like, comment)) f.get(20, TimeUnit.SECONDS);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.post_comments", Integer.class))
                .isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM public.post_interactions", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.posts", Integer.class))
                .isZero();
    }

    @Test
    void rejectedCommentBodiesCannotWriteOrSpoofAuthors() throws Exception {
        var p = create("Comments");
        for (String body :
                List.of(
                        "{}",
                        "{\"content\":null}",
                        "{\"content\":42}",
                        "{\"content\":\" \"}",
                        "{\"content\":\"Hi\",\"authorId\":null}")) {
            mvc.perform(
                            post(path(p.id()) + "/comments")
                                    .header("Authorization", "Bearer second")
                                    .contentType("application/json")
                                    .content(body))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(
                        post(path(p.id()) + "/comments")
                                .header("Authorization", "Bearer second")
                                .contentType("application/json")
                                .content("{\"content\":\"Hi\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.authorId").value(other.toString()));
        assertThat(social.get(h("first"), p.id()).commentCount()).isEqualTo(1);
    }

    @Test
    void socialActionsPreserveAccountFieldsAndOrganizationRowsAreNowVisible() {
        var before = jdbc.queryForList("SELECT * FROM public.users ORDER BY id");
        var p = create("Personal");
        social.interaction(h("first"), p.id(), "LIKE", true);
        social.interaction(h("first"), p.id(), "SAVE", true);
        social.comment(h("first"), p.id(), "Comment");
        social.patch(h("first"), p.id(), true, "Edited");
        assertThat(jdbc.queryForList("SELECT * FROM public.users ORDER BY id")).isEqualTo(before);
        UUID org =
                jdbc.queryForObject(
                        "INSERT INTO public.organizations(name) VALUES ('Future') RETURNING id",
                        UUID.class);
        jdbc.update("UPDATE public.posts SET organization_id=? WHERE id=?", org, p.id());
        assertThat(social.feed(h("first"), 0, 20, false).items()).hasSize(1);
        assertThat(social.feed(h("first"), 0, 20, true).items()).hasSize(1);
        assertThat(social.get(h("first"), p.id()).organization().name()).isEqualTo("Future");
        assertThatThrownBy(() -> social.delete(h("first"), p.id()))
                .isInstanceOf(OrganizationFailure.class)
                .extracting("status")
                .isEqualTo(403);
    }

    @Test
    void persistedAuthorsAcrossResponsesAndConstantPageQueryCounts() throws Exception {
        jdbc.update(
                "UPDATE public.users SET first_name='Jordan',last_name='Davis',bio='Private activity excluded',avatar_url='profile-avatars/avatars/reference.png' WHERE id=?",
                other);
        var first = create("First author");
        var second = social.create(h("second"), "Second author", null);
        assertThat(first.author().id()).isEqualTo(user);
        assertThat(second.author().firstName()).isEqualTo("Jordan");
        assertThat(second.author().lastName()).isEqualTo("Davis");
        assertThat(second.author().avatarUrl()).isEqualTo("profile-avatars/avatars/reference.png");
        assertThat(social.get(h("first"), second.id()).author()).isEqualTo(second.author());
        social.interaction(h("first"), second.id(), "SAVE", true);
        assertThat(social.feed(h("first"), 0, 20, true).items().getFirst().author())
                .isEqualTo(second.author());
        assertThat(social.patch(h("second"), second.id(), true, "Edited").author())
                .isEqualTo(second.author());
        var comment = social.comment(h("second"), first.id(), "From second");
        assertThat(comment.author()).isEqualTo(second.author());
        social.comment(h("first"), first.id(), "From first");
        var authors =
                social.feed(h("first"), 0, 20, false).items().stream()
                        .map(PostResponse::author)
                        .toList();
        assertThat(authors).containsExactly(second.author(), first.author());
        var stats = entityManagerFactory.unwrap(org.hibernate.SessionFactory.class).getStatistics();
        stats.clear();
        social.feed(h("first"), 0, 1, false);
        long feedQueries = stats.getPrepareStatementCount();
        stats.clear();
        social.feed(h("first"), 0, 100, false);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(feedQueries).isEqualTo(2);
        stats.clear();
        social.feed(h("first"), 0, 100, true);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(2);
        stats.clear();
        social.comments(h("first"), first.id(), 0, 1);
        long commentQueries = stats.getPrepareStatementCount();
        stats.clear();
        var page = social.comments(h("first"), first.id(), 0, 100);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(commentQueries).isEqualTo(3);
        assertThat(page.items().stream().map(PostComment.CommentResponse::author))
                .containsExactly(second.author(), first.author());
        mvc.perform(get("/api/users/" + other).header("Authorization", "Bearer first"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.firstName").value("Jordan"))
                .andExpect(jsonPath("$.email").doesNotExist())
                .andExpect(jsonPath("$.role").doesNotExist());
        for (String route :
                List.of(
                        path(second.id()),
                        "/api/posts",
                        "/api/users/me/saved-posts",
                        path(first.id()) + "/comments")) {
            var response =
                    mvc.perform(get(route).header("Authorization", "Bearer first"))
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            assertThat(response)
                    .contains("Jordan", "Davis", "avatarUrl")
                    .doesNotContain(
                            "@example.test",
                            "email",
                            "organizationRole",
                            "Private activity excluded",
                            "savedPosts",
                            "hourHistory");
        }
        jdbc.update("UPDATE public.users SET first_name='Updated' WHERE id=?", other);
        assertThat(social.get(h("first"), second.id()).author().firstName()).isEqualTo("Updated");
        assertThat(
                        social.comments(h("first"), first.id(), 0, 20)
                                .items()
                                .getFirst()
                                .author()
                                .firstName())
                .isEqualTo("Updated");
    }

    @Test
    void schemaKeysDefaultsRlsPrivilegesAndCascades() {
        var p = create("Schema");
        assertThat(p.id().version()).isEqualTo(4);
        jdbc.update(
                "INSERT INTO public.post_interactions(user_id,post_id,interaction_type) VALUES (?,?,'LIKE')",
                user,
                p.id());
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO public.post_interactions(user_id,post_id,interaction_type) VALUES (?,?,'LIKE')",
                                        user,
                                        p.id()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO public.post_interactions(user_id,post_id,interaction_type) VALUES (?,?,'SHARE')",
                                        user,
                                        p.id()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO public.post_comments(post_id,author_id,content) VALUES (?,?,'x')",
                                        UUID.randomUUID(),
                                        user))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(
                        () ->
                                jdbc.update(
                                        "INSERT INTO public.posts(author_id,text_content) VALUES (?,'x')",
                                        UUID.randomUUID()))
                .isInstanceOf(DataIntegrityViolationException.class);
        for (String table : List.of("posts", "post_interactions", "post_comments")) {
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT relrowsecurity FROM pg_class WHERE oid=?::regclass",
                                    Boolean.class,
                                    "public." + table))
                    .isTrue();
            assertThat(
                            jdbc.queryForObject(
                                    "SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename=?",
                                    Integer.class,
                                    table))
                    .isZero();
            for (String role : List.of("anon", "authenticated"))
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
                                            "SELECT has_table_privilege(?,?,?)",
                                            Boolean.class,
                                            role,
                                            "public." + table,
                                            privilege))
                            .isFalse();
        }
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM pg_constraint WHERE conrelid IN ('public.post_comments'::regclass,'public.post_interactions'::regclass) AND contype='f' AND confdeltype='c'",
                                Integer.class))
                .isEqualTo(2);
        assertThat(
                        jdbc.queryForList(
                                "SELECT indexname FROM pg_indexes WHERE schemaname='public'",
                                String.class))
                .contains(
                        "posts_feed_idx",
                        "post_comments_page_idx",
                        "post_interactions_counts_idx",
                        "post_interactions_personal_idx");
    }

    UUID organization(String name) {
        return jdbc.queryForObject(
                "INSERT INTO public.organizations(name) VALUES (?) RETURNING id", UUID.class, name);
    }

    void manager(UUID member, UUID organization, String role) {
        jdbc.update(
                "UPDATE public.users SET organization_id=?,organization_role=? WHERE id=?",
                organization,
                role,
                member);
    }

    @Test
    void ownerAndAdminCreateWithRealPersistedAuthorshipAndMultipart() throws Exception {
        UUID org = organization("Atlanta Outreach");
        manager(user, org, "OWNER");
        manager(other, org, "ADMIN");
        var ownerPost = social.createOrganization(h("first"), "Owner update", null);
        assertThat(ownerPost.authorId()).isEqualTo(user);
        assertThat(ownerPost.organizationId()).isEqualTo(org);
        assertThat(ownerPost.authorType()).isEqualTo(PostResponse.AuthorType.ORGANIZATION);
        assertThat(ownerPost.organization())
                .isEqualTo(new PostResponse.OrganizationSummary(org, "Atlanta Outreach"));
        assertThat(
                        jdbc.queryForMap(
                                "SELECT author_id,organization_id FROM public.posts WHERE id=?",
                                ownerPost.id()))
                .containsEntry("author_id", user)
                .containsEntry("organization_id", org);
        mvc.perform(
                        multipart("/api/organizations/me/posts")
                                .file(ValidatedImageTest.file("png"))
                                .param("textContent", "Admin photo")
                                .header("Authorization", "Bearer second"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.organization.id").value(org.toString()))
                .andExpect(jsonPath("$.organization.name").value("Atlanta Outreach"))
                .andExpect(jsonPath("$.authorId").value(other.toString()))
                .andExpect(jsonPath("$.authorType").value("ORGANIZATION"));
        assertThat(create("Personal still personal").authorType())
                .isEqualTo(PostResponse.AuthorType.MEMBER);
        assertThat(create("Personal").organizationId()).isNull();
        // Authenticated readers may see the organization identity, never private profile fields.
        mvc.perform(get(path(ownerPost.id())).header("Authorization", "Bearer second"))
                .andExpect(jsonPath("$.organization.description").doesNotExist())
                .andExpect(jsonPath("$.organization.website").doesNotExist())
                .andExpect(jsonPath("$.organization.logoUrl").doesNotExist())
                .andExpect(jsonPath("$.author.email").doesNotExist())
                .andExpect(jsonPath("$.author.organizationRole").doesNotExist());
    }

    @Test
    void creationCannotTargetAnotherOrganizationOrForgeIdentity() throws Exception {
        UUID org = organization("A"), otherOrg = organization("B");
        manager(user, org, "OWNER");
        manager(other, otherOrg, "OWNER");
        for (String claim : List.of("organizationId", "authorId", "organizationRole", "role")) {
            mvc.perform(
                            post("/api/organizations/me/posts")
                                    .header("Authorization", "Bearer second")
                                    .contentType("application/json")
                                    .content(
                                            "{\"textContent\":\"Forged\",\""
                                                    + claim
                                                    + "\":\""
                                                    + org
                                                    + "\"}"))
                    .andExpect(status().isBadRequest());
        }
        var b = social.createOrganization(h("second"), "B only", null);
        assertThat(b.organizationId()).isEqualTo(otherOrg);
        assertThat(b.authorId()).isEqualTo(other);
        UUID volunteer = account("volunteer");
        assertThat(volunteer).isNotNull();
        mvc.perform(
                        post("/api/organizations/me/posts")
                                .header("Authorization", "Bearer volunteer")
                                .contentType("application/json")
                                .content("{\"textContent\":\"Denied\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM public.posts", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void sameOrganizationManagersCanMutateAllRoutesAndFormerCreatorCannot() throws Exception {
        UUID org = organization("A");
        manager(user, org, "ADMIN");
        manager(other, org, "OWNER");
        var p = social.createOrganization(h("first"), "Created by admin", null);
        assertThat(social.patch(h("first"), p.id(), true, "Creator edits").textContent())
                .isEqualTo("Creator edits");
        assertThat(social.patch(h("second"), p.id(), true, "Owner edits").authorId())
                .isEqualTo(user);
        social.image(h("second"), p.id(), ValidatedImageTest.file("png"), false);
        social.image(h("second"), p.id(), null, true);
        // A different ADMIN may act, without becoming the attributed creator.
        UUID another = account("another-admin");
        manager(another, org, "ADMIN");
        assertThat(social.patch(h("another-admin"), p.id(), true, "Another admin").authorId())
                .isEqualTo(user);
        manager(user, null, null);
        assertAllPostMutationsForbidden("first", p.id());
        social.delete(h("second"), p.id());
        mvc.perform(get(path(p.id())).header("Authorization", "Bearer first"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("POST_NOT_FOUND"));
    }

    void assertAllPostMutationsForbidden(String token, UUID postId) throws Exception {
        clearInvocations(storage);
        for (var request :
                List.of(
                        patch(path(postId))
                                .contentType("application/json")
                                .content("{\"textContent\":\"Denied\"}"),
                        delete(path(postId)),
                        delete(path(postId) + "/image"),
                        multipart(path(postId) + "/image")
                                .file(ValidatedImageTest.file("png"))
                                .with(
                                        r -> {
                                            r.setMethod("PUT");
                                            return r;
                                        })))
            mvc.perform(request.header("Authorization", "Bearer " + token))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        verifyNoInteractions(storage);
    }

    @Test
    void organizationCommentRemovalUsesCurrentMatchingManagerPermissions() throws Exception {
        UUID org = organization("A"), otherOrg = organization("B");
        manager(user, org, "OWNER");
        var post = social.createOrganization(h("first"), "Organization A", null);
        var comment = social.comment(h("second"), post.id(), "Volunteer comment");
        UUID admin = account("same-admin");
        manager(admin, org, "ADMIN");
        UUID unrelated = account("unrelated-manager");
        manager(unrelated, otherOrg, "OWNER");
        assertAllPostMutationsForbidden("unrelated-manager", post.id());
        String commentPath = path(post.id()) + "/comments/" + comment.id();
        mvc.perform(delete(commentPath).header("Authorization", "Bearer unrelated-manager"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        manager(unrelated, null, null);
        jdbc.update("UPDATE public.users SET role='ADMIN' WHERE id=?", unrelated);
        assertAllPostMutationsForbidden("unrelated-manager", post.id());
        mvc.perform(delete(commentPath).header("Authorization", "Bearer unrelated-manager"))
                .andExpect(status().isForbidden());
        social.interaction(h("second"), post.id(), "LIKE", true);
        social.interaction(h("second"), post.id(), "SAVE", true);
        var read = social.get(h("second"), post.id());
        assertThat(read.liked()).isTrue();
        assertThat(read.saved()).isTrue();
        assertThat(read.likeCount()).isEqualTo(1);
        assertThat(read.commentCount()).isEqualTo(1);
        var personal = social.create(h("second"), "Personal volunteer post", null);
        assertAllPostMutationsForbidden("first", personal.id());
        mvc.perform(delete(commentPath).header("Authorization", "Bearer same-admin"))
                .andExpect(status().isNoContent());
        assertThat(social.get(h("second"), post.id()).commentCount()).isZero();

        var ownerRemoval = social.comment(h("second"), post.id(), "Second volunteer comment");
        social.deleteComment(h("first"), post.id(), ownerRemoval.id());
        assertThat(social.get(h("second"), post.id()).commentCount()).isZero();

        var own = social.comment(h("second"), post.id(), "Still mine");
        manager(user, null, null);
        mvc.perform(
                        delete(path(post.id()) + "/comments/" + own.id())
                                .header("Authorization", "Bearer first"))
                .andExpect(status().isForbidden());
        social.deleteComment(h("second"), post.id(), own.id());
        assertThat(social.get(h("second"), post.id()).commentCount()).isZero();
    }

    @Test
    void discoversTheMixedFeedWithFiltersReasonsAndStablePagination() throws Exception {
        UUID food = UUID.fromString("a739afdb-8ed8-4814-a925-278e88c90855");
        UUID environment = UUID.fromString("75ae3610-ac80-4a9b-b393-6f57217f0737");
        UUID interestOrg = organization("Interest organization");
        UUID followedOrg = organization("Followed organization");
        var orgOwner = account("org-owner");
        manager(other, interestOrg, "OWNER");
        manager(orgOwner, followedOrg, "OWNER");
        account("new-member");

        var personal = social.create(h("second"), "Personal from followed person", null);
        var shared = social.createOrganization(h("second"), "Two shared interests", null);
        var followed = social.createOrganization(h("org-owner"), "Followed organization", null);
        var general = social.create(h("new-member"), "General post", null);
        var own = create("My own post");
        jdbc.update(
                """
                UPDATE public.posts SET created_at = CASE
                    WHEN id = ? THEN TIMESTAMPTZ '2026-11-20 00:00:00Z'
                    WHEN id IN (?, ?) THEN TIMESTAMPTZ '2026-11-21 00:00:00Z'
                    WHEN id = ? THEN TIMESTAMPTZ '2026-11-22 00:00:00Z'
                    ELSE TIMESTAMPTZ '2026-11-23 00:00:00Z'
                END
                """,
                personal.id(),
                shared.id(),
                followed.id(),
                general.id());
        jdbc.update(
                "INSERT INTO public.user_interests VALUES (?,?), (?,?)",
                user,
                food,
                user,
                environment);
        jdbc.update(
                "INSERT INTO public.organization_interests VALUES (?,?), (?,?)",
                interestOrg,
                food,
                interestOrg,
                environment);
        jdbc.update(
                "INSERT INTO public.user_follows (follower_user_id,followed_user_id) VALUES (?,?)",
                user,
                other);
        jdbc.update(
                "INSERT INTO public.organization_follows (follower_user_id,organization_id) VALUES (?,?)",
                user,
                followedOrg);
        social.interaction(h("first"), shared.id(), "LIKE", true);
        social.interaction(h("first"), shared.id(), "SAVE", true);
        social.comment(h("second"), shared.id(), "One comment");

        var tied =
                List.of(shared.id().toString(), followed.id().toString()).stream()
                        .sorted(Comparator.reverseOrder())
                        .toList();
        var chronological =
                List.of(
                        own.id().toString(),
                        general.id().toString(),
                        tied.get(0),
                        tied.get(1),
                        personal.id().toString());
        assertThat(feedIds(discovery("first", ""))).containsExactlyElementsOf(chronological);
        assertThat(discovery("first", "").path("items").get(0).has("following")).isFalse();
        assertThat(feedIds(discovery("first", "sort=newest")))
                .containsExactlyElementsOf(chronological);
        assertThat(feedIds(discovery("new-member", "sort=recommended")))
                .containsExactlyElementsOf(chronological);

        var first = discovery("first", "sort=recommended&size=2&page=0");
        var second = discovery("first", "sort=recommended&size=2&page=1");
        var third = discovery("first", "sort=recommended&size=2&page=2");
        assertThat(feedIds(first)).containsExactlyElementsOf(tied);
        assertThat(first.path("hasNext").asBoolean()).isTrue();
        assertThat(feedIds(second)).containsExactly(personal.id().toString(), own.id().toString());
        assertThat(second.path("hasNext").asBoolean()).isTrue();
        assertThat(feedIds(third)).containsExactly(general.id().toString());
        assertThat(third.path("hasNext").asBoolean()).isFalse();

        var item =
                discovery("first", "sort=recommended&following=not-following&recommendedOnly=true")
                        .path("items")
                        .get(0);
        assertThat(item.path("id").asString()).isEqualTo(shared.id().toString());
        assertThat(item.path("organization").path("name").asString())
                .isEqualTo("Interest organization");
        assertThat(item.path("following").asBoolean())
                .isFalse(); // The viewer follows the actor only.
        assertThat(item.path("recommendationReasons").size()).isEqualTo(1);
        assertThat(item.path("recommendationReasons").get(0).path("type").asString())
                .isEqualTo("MATCHED_INTEREST");
        assertThat(item.path("recommendationReasons").get(0).path("interestName").asString())
                .isEqualTo("Environment & Outdoors");
        assertThat(item.path("likeCount").asLong()).isEqualTo(1);
        assertThat(item.path("commentCount").asLong()).isEqualTo(1);
        assertThat(item.path("liked").asBoolean()).isTrue();
        assertThat(item.path("saved").asBoolean()).isTrue();
        assertThat(item.has("post")).isFalse();

        assertThat(feedIds(discovery("first", "following=following&sort=recommended")))
                .containsExactly(followed.id().toString(), personal.id().toString());
        assertThat(feedIds(discovery("first", "following=not-following&authorType=member")))
                .containsExactly(general.id().toString());
        assertThat(
                        feedIds(
                                discovery(
                                        "first",
                                        "recommendedOnly=true&authorType=organization&interestIds="
                                                + food
                                                + ","
                                                + environment
                                                + ","
                                                + food)))
                .containsExactly(shared.id().toString());
        assertThat(feedIds(discovery("first", "authorType=member&interestIds=" + food))).isEmpty();
        assertThat(feedIds(discovery("new-member", "recommendedOnly=true"))).isEmpty();

        jdbc.update(
                "INSERT INTO public.organization_follows (follower_user_id,organization_id) VALUES (?,?)",
                user,
                interestOrg);
        var both =
                discovery(
                        "first", "authorType=organization&following=following&interestIds=" + food);
        assertThat(feedIds(both)).containsExactly(shared.id().toString());
        var reasons = both.path("items").get(0).path("recommendationReasons");
        assertThat(reasons.size()).isEqualTo(2);
        assertThat(reasons.get(0).path("type").asString()).isEqualTo("FOLLOWED_AUTHOR");
        assertThat(reasons.get(1).path("type").asString()).isEqualTo("MATCHED_INTEREST");
    }

    @Test
    void postTagsPersistAndMatchTheFeedWithoutDuplicatingOrganizationPosts() throws Exception {
        UUID food = UUID.fromString("a739afdb-8ed8-4814-a925-278e88c90855");
        UUID outdoors = UUID.fromString("75ae3610-ac80-4a9b-b393-6f57217f0737");
        UUID org = organization("Tagged organization");
        manager(other, org, "OWNER");
        jdbc.update(
                "INSERT INTO public.user_interests VALUES (?, ?), (?, ?)",
                user,
                food,
                user,
                outdoors);
        jdbc.update("INSERT INTO public.organization_interests VALUES (?, ?)", org, food);

        var personalResult =
                mvc.perform(
                                post("/api/posts")
                                        .header("Authorization", "Bearer second")
                                        .contentType("application/json")
                                        .content(
                                                """
                                        {"textContent":"Volunteer update","interestIds":["%s","%s","%s"]}
                                        """
                                                        .formatted(food, outdoors, outdoors)))
                        .andExpect(status().isCreated())
                        .andExpect(jsonPath("$.interestTags.length()").value(2))
                        .andReturn();
        var personal =
                UUID.fromString(
                        json.readTree(personalResult.getResponse().getContentAsString())
                                .path("id")
                                .asString());
        var organizationResult =
                mvc.perform(
                                multipart("/api/organizations/me/posts")
                                        .file(ValidatedImageTest.file("png"))
                                        .param("interestIds", outdoors.toString())
                                        .header("Authorization", "Bearer second"))
                        .andExpect(status().isCreated())
                        .andExpect(jsonPath("$.interestTags[0].id").value(outdoors.toString()))
                        .andReturn();
        var imagePost =
                UUID.fromString(
                        json.readTree(organizationResult.getResponse().getContentAsString())
                                .path("id")
                                .asString());
        var general = create("General");
        jdbc.update(
                "UPDATE public.posts SET created_at = NOW() + INTERVAL '1 day' WHERE id = ?",
                general.id());

        var ranked = discovery("first", "sort=recommended");
        assertThat(feedIds(ranked).subList(0, 2))
                .containsExactlyInAnyOrder(personal.toString(), imagePost.toString());
        assertThat(feedIds(ranked).get(2)).isEqualTo(general.id().toString());
        var tagged =
                discovery(
                        "first", "following=not-following&recommendedOnly=true&authorType=member");
        assertThat(feedIds(tagged)).containsExactly(personal.toString());
        var reason = tagged.path("items").get(0).path("recommendationReasons").get(0);
        assertThat(reason.path("type").asString()).isEqualTo("MATCHED_POST_INTEREST");
        assertThat(reason.path("interestId").asString()).isEqualTo(outdoors.toString());

        var filtered =
                discovery("first", "authorType=organization&interestIds=" + food + "," + outdoors);
        assertThat(feedIds(filtered)).containsExactly(imagePost.toString());
        assertThat(
                        filtered.path("items")
                                .get(0)
                                .path("recommendationReasons")
                                .get(0)
                                .path("interestId")
                                .asString())
                .isEqualTo(outdoors.toString());
        assertThat(feedIds(discovery("first", "interestIds=" + food)))
                .containsExactlyInAnyOrder(personal.toString(), imagePost.toString());

        assertThat(social.patch(h("second"), personal, true, "New text").interestTags()).hasSize(2);
        String clear = json.writeValueAsString(Map.of("interestIds", List.of()));
        mvc.perform(
                        patch(path(personal))
                                .header("Authorization", "Bearer first")
                                .contentType("application/json")
                                .content(clear))
                .andExpect(status().isForbidden());
        mvc.perform(
                        patch(path(personal))
                                .header("Authorization", "Bearer second")
                                .contentType("application/json")
                                .content(clear))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.textContent").value("New text"))
                .andExpect(jsonPath("$.interestTags").isEmpty());
        assertThat(feedIds(discovery("first", "interestIds=" + food)))
                .containsExactly(imagePost.toString());

        mvc.perform(
                        patch(path(imagePost))
                                .header("Authorization", "Bearer second")
                                .contentType("application/json")
                                .content(
                                        """
                                {"interestIds":["%s"]}
                                """
                                                .formatted(UUID.randomUUID())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UNKNOWN_INTEREST"));
        assertThat(social.get(h("second"), imagePost).interestTags()).hasSize(1);
        social.delete(h("second"), imagePost);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT count(*) FROM public.post_interests WHERE post_id = ?",
                                Integer.class,
                                imagePost))
                .isZero();
    }

    private JsonNode discovery(String token, String query) throws Exception {
        var result =
                mvc.perform(
                                get("/api/posts" + (query.isEmpty() ? "" : "?" + query))
                                        .header("Authorization", "Bearer " + token))
                        .andExpect(status().isOk())
                        .andExpect(header().string("Cache-Control", "no-store"))
                        .andReturn();
        return json.readTree(result.getResponse().getContentAsString());
    }

    private static List<String> feedIds(JsonNode page) {
        var ids = new ArrayList<String>();
        for (var item : page.path("items")) ids.add(item.path("id").asString());
        return ids;
    }

    @Test
    void mixedOrganizationsUseStableUnifiedPaginationSavedReadsAndConstantQueryCounts() {
        UUID org = organization("A"), otherOrg = organization("B");
        manager(user, org, "OWNER");
        manager(other, otherOrg, "OWNER");
        var personal = create("Personal");
        var a = social.createOrganization(h("first"), "A", null);
        var b = social.createOrganization(h("second"), "B", null);
        for (var p : List.of(personal, a, b)) social.interaction(h("first"), p.id(), "SAVE", true);
        jdbc.execute("UPDATE public.posts SET created_at='2026-01-01'");
        jdbc.execute("UPDATE public.post_interactions SET created_at='2026-01-01'");
        var expected =
                jdbc.queryForList(
                        "SELECT id FROM public.posts ORDER BY created_at DESC,id DESC", UUID.class);
        for (boolean saved : List.of(false, true)) {
            var actual = new ArrayList<UUID>();
            for (int page = 0; page < 3; page++) {
                var result = social.feed(h("first"), page, 1, saved);
                actual.add(result.items().getFirst().id());
                assertThat(result.hasNext()).isEqualTo(page < 2);
            }
            assertThat(actual).containsExactlyElementsOf(expected);
        }
        assertThat(social.get(h("first"), a.id()).organization().name()).isEqualTo("A");
        assertThat(social.get(h("first"), b.id()).organization().name()).isEqualTo("B");
        jdbc.update("UPDATE public.organizations SET name='Renamed' WHERE id=?", org);
        assertThat(social.get(h("first"), a.id()).organization().name()).isEqualTo("Renamed");
        var stats = entityManagerFactory.unwrap(org.hibernate.SessionFactory.class).getStatistics();
        for (boolean saved : List.of(false, true)) {
            stats.clear();
            social.feed(h("first"), 0, 1, saved);
            long small = stats.getPrepareStatementCount();
            stats.clear();
            social.feed(h("first"), 0, 100, saved);
            assertThat(stats.getPrepareStatementCount()).isEqualTo(small).isEqualTo(2);
        }
        // The reviewed FK prevents dangling organization authors, including privileged deletes.
        assertThatThrownBy(() -> jdbc.update("DELETE FROM public.organizations WHERE id=?", org))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT indexdef FROM pg_indexes WHERE indexname='posts_unified_feed_idx'",
                                String.class))
                .contains("created_at DESC, id DESC")
                .doesNotContain("WHERE");
    }
}
