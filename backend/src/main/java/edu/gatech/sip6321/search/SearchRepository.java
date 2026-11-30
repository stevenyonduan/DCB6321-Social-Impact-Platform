package edu.gatech.sip6321.search;

import edu.gatech.sip6321.auth.MemberProfileResponse;
import edu.gatech.sip6321.opportunity.OpportunityCard;
import edu.gatech.sip6321.opportunity.RegistrationType;
import edu.gatech.sip6321.organization.OrganizationResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.*;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
class SearchRepository {
    private final JdbcClient jdbc;

    SearchRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private static final String PEOPLE =
            """
            WITH documents AS (
                SELECT base.*,
                       lower(btrim(regexp_replace(
                    translate(coalesce(first_name || ' ' || last_name, ''), :whitespace, :spaces),
                    ' +', ' ', 'g'))) AS n0,
                       lower(btrim(regexp_replace(
                    translate(coalesce(first_name, ''), :whitespace, :spaces),
                    ' +', ' ', 'g'))) AS n1,
                       lower(btrim(regexp_replace(
                    translate(coalesce(last_name, ''), :whitespace, :spaces),
                    ' +', ' ', 'g'))) AS n2,
                       to_tsvector('english', coalesce(bio, '')) AS document
                FROM (
                    SELECT id, first_name, last_name, bio, avatar_url FROM public.users
                ) base
            ), matches AS (
                SELECT documents.*,
                       CASE WHEN n0 = :q OR n1 = :q OR n2 = :q THEN 1
                            WHEN strpos(n0, :q) > 0 OR strpos(n1, :q) > 0 OR strpos(n2, :q) > 0 THEN 2
                            ELSE 3 END AS tier,
                       plainto_tsquery('english', :q) AS terms
                FROM documents
            )
            SELECT * FROM matches
            WHERE tier < 3 OR document @@ terms
            ORDER BY tier,
                     CASE WHEN tier = 3 THEN ts_rank_cd(document, terms) ELSE 0 END DESC,
                     n0 ASC, id ASC
            LIMIT :limit OFFSET :offset
            """;

    private static final String ORGANIZATIONS =
            """
            WITH documents AS (
                SELECT base.*,
                       lower(btrim(regexp_replace(
                    translate(coalesce(name, ''), :whitespace, :spaces),
                    ' +', ' ', 'g'))) AS n0,
                       to_tsvector('english', coalesce(description, '') || ' ' || coalesce(labels, '')) AS document
                FROM (
                    SELECT o.id, o.name, o.description, o.website, o.is_verified, o.created_at,
                           tags.labels
                    FROM public.organizations o
                    LEFT JOIN LATERAL (
                        SELECT string_agg(i.name, ' ' ORDER BY i.id) AS labels
                        FROM public.organization_interests oi
                        JOIN public.interests i ON i.id = oi.interest_id
                        WHERE oi.organization_id = o.id
                    ) tags ON true
                ) base
            ), matches AS (
                SELECT documents.*,
                       CASE WHEN n0 = :q THEN 1
                            WHEN strpos(n0, :q) > 0 THEN 2
                            ELSE 3 END AS tier,
                       plainto_tsquery('english', :q) AS terms
                FROM documents
            )
            SELECT * FROM matches
            WHERE tier < 3 OR document @@ terms
            ORDER BY tier,
                     CASE WHEN tier = 3 THEN ts_rank_cd(document, terms) ELSE 0 END DESC,
                     n0 ASC, id ASC
            LIMIT :limit OFFSET :offset
            """;

    private static final String OPPORTUNITIES =
            """
            WITH documents AS (
                SELECT base.*,
                       lower(btrim(regexp_replace(
                    translate(coalesce(title, ''), :whitespace, :spaces),
                    ' +', ' ', 'g'))) AS n0,
                       to_tsvector('english', coalesce(description, '') || ' ' || coalesce(labels, '')) AS document
                FROM (
                    SELECT e.id, e.organization_id, o.name AS organization_name,
                           e.title, e.description, e.image_url, e.event_start, e.event_end,
                           e.location, e.registration_type, e.registration_url, tags.labels
                    FROM public.events e
                    JOIN public.organizations o ON o.id = e.organization_id
                    LEFT JOIN LATERAL (
                        SELECT string_agg(i.name, ' ' ORDER BY i.id) AS labels
                        FROM public.organization_interests oi
                        JOIN public.interests i ON i.id = oi.interest_id
                        WHERE oi.organization_id = o.id
                    ) tags ON true
                    WHERE e.event_start > :cutoff
                ) base
            ), matches AS (
                SELECT documents.*,
                       CASE WHEN n0 = :q THEN 1
                            WHEN strpos(n0, :q) > 0 THEN 2
                            ELSE 3 END AS tier,
                       plainto_tsquery('english', :q) AS terms
                FROM documents
            )
            SELECT * FROM matches
            WHERE tier < 3 OR document @@ terms
            ORDER BY tier,
                     CASE WHEN tier = 3 THEN ts_rank_cd(document, terms) ELSE 0 END DESC,
                     event_start ASC, id ASC
            LIMIT :limit OFFSET :offset
            """;

    Slice<MemberProfileResponse> people(String text, Pageable page) {
        return execute(
                PEOPLE,
                text,
                null,
                page,
                (rs, row) ->
                        new MemberProfileResponse(
                                rs.getObject("id", UUID.class),
                                rs.getString("first_name"),
                                rs.getString("last_name"),
                                rs.getString("bio"),
                                rs.getString("avatar_url")));
    }

    Slice<OrganizationResponse> organizations(String text, Pageable page) {
        return execute(
                ORGANIZATIONS,
                text,
                null,
                page,
                (rs, row) ->
                        new OrganizationResponse(
                                rs.getObject("id", UUID.class),
                                rs.getString("name"),
                                rs.getString("description"),
                                rs.getString("website"),
                                rs.getBoolean("is_verified"),
                                rs.getTimestamp("created_at").toInstant()));
    }

    Slice<OpportunityCard> opportunities(String text, Instant cutoff, Pageable page) {
        return execute(
                OPPORTUNITIES,
                text,
                cutoff,
                page,
                (rs, row) ->
                        new OpportunityCard(
                                rs.getObject("id", UUID.class),
                                rs.getObject("organization_id", UUID.class),
                                rs.getString("organization_name"),
                                rs.getString("title"),
                                rs.getString("description"),
                                rs.getString("image_url"),
                                rs.getTimestamp("event_start").toInstant(),
                                rs.getTimestamp("event_end").toInstant(),
                                rs.getString("location"),
                                RegistrationType.valueOf(rs.getString("registration_type")),
                                rs.getString("registration_url")));
    }

    private <T> Slice<T> execute(
            String sql, String text, Instant cutoff, Pageable page, RowMapper<T> mapper) {
        // SQL is fixed; user input is bound, including literal substring and plain-text FTS terms.
        var query =
                jdbc.sql(sql)
                        .param("q", text)
                        .param("whitespace", SearchQuery.WHITESPACE)
                        .param("spaces", " ".repeat(SearchQuery.WHITESPACE.length()))
                        .param("limit", page.getPageSize() + 1)
                        .param("offset", page.getOffset());
        if (cutoff != null) query = query.param("cutoff", Timestamp.from(cutoff));
        var rows = query.query(mapper).list();
        boolean next = rows.size() > page.getPageSize();
        return new SliceImpl<>(next ? rows.subList(0, page.getPageSize()) : rows, page, next);
    }
}
