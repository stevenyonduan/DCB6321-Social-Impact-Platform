package edu.gatech.sip6321.social;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.domain.SliceImpl;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Repository;

@Repository
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
class FeedDiscoveryRepository {
    private final JdbcClient jdbc;

    FeedDiscoveryRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Slice<FeedPostResponse> discover(UUID viewer, FeedCriteria criteria, Pageable page) {
        // Only fixed fragments are concatenated. A lateral match returns at most one row per post.
        String sql =
                """
                WITH candidates AS (
                    SELECT p.id, p.created_at, p.author_id, p.organization_id,
                           CASE WHEN p.organization_id IS NULL THEN EXISTS (
                               SELECT 1 FROM public.user_follows f
                               WHERE f.follower_user_id = :viewer AND f.followed_user_id = p.author_id
                           ) ELSE EXISTS (
                               SELECT 1 FROM public.organization_follows f
                               WHERE f.follower_user_id = :viewer AND f.organization_id = p.organization_id
                           ) END AS following,
                           matched.id AS interest_id, matched.name AS interest_name, matched.direct AS direct_interest
                    FROM public.posts p
                    LEFT JOIN LATERAL (
                        SELECT i.id, i.name, tags.direct
                        FROM (
                            SELECT interest_id, true AS direct FROM public.post_interests
                            WHERE post_id = p.id
                            UNION ALL
                            SELECT interest_id, false FROM public.organization_interests
                            WHERE organization_id = p.organization_id
                        ) tags
                        JOIN public.user_interests ui ON ui.interest_id = tags.interest_id
                        JOIN public.interests i ON i.id = tags.interest_id
                        WHERE ui.user_id = :viewer
                        ORDER BY tags.direct DESC, lower(i.name), i.id
                        LIMIT 1
                    ) matched ON true
                    WHERE true
                """;
        if (criteria.authorType() == PostResponse.AuthorType.MEMBER)
            sql += " AND p.organization_id IS NULL\n";
        if (criteria.authorType() == PostResponse.AuthorType.ORGANIZATION)
            sql += " AND p.organization_id IS NOT NULL\n";
        if (!criteria.interestIds().isEmpty())
            sql +=
                    """
                    AND (
                        EXISTS (
                            SELECT 1 FROM public.post_interests pi
                            WHERE pi.post_id = p.id AND pi.interest_id = ANY(:interests)
                        ) OR EXISTS (
                            SELECT 1 FROM public.organization_interests oi
                            WHERE oi.organization_id = p.organization_id
                              AND oi.interest_id = ANY(:interests)
                        )
                    )
                    """;
        sql +=
                """
                ), ranked AS (
                    SELECT *, (following OR interest_id IS NOT NULL) AS recommended
                    FROM candidates WHERE true
                """;
        if (Boolean.TRUE.equals(criteria.following())) sql += " AND following";
        if (Boolean.FALSE.equals(criteria.following()))
            sql += " AND NOT following AND (organization_id IS NOT NULL OR author_id <> :viewer)";
        String ordering =
                (criteria.recommendedSort() ? "recommended DESC, " : "")
                        + "created_at DESC, id DESC";
        sql += "), selected AS (SELECT * FROM ranked";
        if (criteria.recommendedOnly()) sql += " WHERE recommended";
        sql += " ORDER BY " + ordering + " LIMIT :limit OFFSET :offset)";
        sql +=
                """
                 SELECT s.id, s.created_at, s.recommended, s.following, s.interest_id, s.interest_name,
                        s.direct_interest,
                        p.author_id, p.organization_id, p.text_content, p.image_url, p.updated_at,
                        a.first_name, a.last_name, a.avatar_url, o.name AS organization_name,
                        (SELECT count(*) FROM public.post_interactions i
                            WHERE i.post_id = p.id AND i.interaction_type = 'LIKE') AS like_count,
                        (SELECT count(*) FROM public.post_comments c WHERE c.post_id = p.id) AS comment_count,
                        EXISTS (SELECT 1 FROM public.post_interactions i
                            WHERE i.post_id = p.id AND i.interaction_type = 'LIKE' AND i.user_id = :viewer) AS liked,
                        EXISTS (SELECT 1 FROM public.post_interactions i
                            WHERE i.post_id = p.id AND i.interaction_type = 'SAVE' AND i.user_id = :viewer) AS saved
                 FROM selected s
                 JOIN public.posts p ON p.id = s.id
                 JOIN public.users a ON a.id = p.author_id
                 LEFT JOIN public.organizations o ON o.id = p.organization_id
                """;
        sql +=
                " ORDER BY "
                        + (criteria.recommendedSort() ? "s.recommended DESC, " : "")
                        + "s.created_at DESC, s.id DESC";

        var query =
                jdbc.sql(sql)
                        .param("viewer", viewer)
                        .param("limit", page.getPageSize() + 1)
                        .param("offset", page.getOffset());
        if (!criteria.interestIds().isEmpty())
            query =
                    query.param(
                            "interests",
                            new SqlArrayValue("uuid", criteria.interestIds().toArray()));
        var rows = query.query((rs, index) -> read(rs)).list();
        boolean hasNext = rows.size() > page.getPageSize();
        return new SliceImpl<>(hasNext ? rows.subList(0, page.getPageSize()) : rows, page, hasNext);
    }

    private static FeedPostResponse read(ResultSet rs) throws SQLException {
        var post =
                new PostResponse(
                        rs.getObject("id", UUID.class),
                        rs.getObject("author_id", UUID.class),
                        rs.getObject("organization_id", UUID.class),
                        rs.getString("text_content"),
                        rs.getString("image_url"),
                        rs.getTimestamp("created_at").toInstant(),
                        rs.getTimestamp("updated_at").toInstant(),
                        rs.getLong("like_count"),
                        rs.getLong("comment_count"),
                        rs.getBoolean("liked"),
                        rs.getBoolean("saved"),
                        rs.getString("first_name"),
                        rs.getString("last_name"),
                        rs.getString("avatar_url"),
                        rs.getString("organization_name"));
        return FeedPostResponse.of(
                post,
                rs.getBoolean("following"),
                rs.getObject("interest_id", UUID.class),
                rs.getString("interest_name"),
                rs.getBoolean("direct_interest"));
    }
}
