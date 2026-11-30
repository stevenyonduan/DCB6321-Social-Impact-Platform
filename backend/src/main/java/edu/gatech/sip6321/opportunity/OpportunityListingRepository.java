package edu.gatech.sip6321.opportunity;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Set;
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
class OpportunityListingRepository {
    private final JdbcClient jdbc;

    OpportunityListingRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Slice<OpportunityCard> upcoming(
            Instant cutoff,
            Instant start,
            Instant end,
            Set<UUID> interestIds,
            UUID recommendedFor,
            Pageable pageable) {
        // Only fixed SQL fragments are composed; every request value is a bound parameter.
        String sql =
                """
                SELECT e.id, e.organization_id, o.name AS organization_name,
                       e.title, e.description, e.image_url, e.event_start, e.event_end,
                       e.location, e.registration_type, e.registration_url
                FROM public.events e
                JOIN public.organizations o ON o.id = e.organization_id
                WHERE e.event_start > :cutoff
                """;
        if (start != null) sql += " AND e.event_start >= :start";
        if (end != null) sql += " AND e.event_start < :end";
        if (!interestIds.isEmpty())
            sql +=
                    """
                 AND EXISTS (
                     SELECT 1 FROM public.organization_interests oi
                     WHERE oi.organization_id = e.organization_id
                       AND oi.interest_id = ANY(:interestIds))
                """;
        sql += " ORDER BY ";
        if (recommendedFor != null)
            sql +=
                    """
                    (EXISTS (
                        SELECT 1 FROM public.organization_follows f
                        WHERE f.follower_user_id = :viewer AND f.organization_id = e.organization_id
                    ) OR EXISTS (
                        SELECT 1 FROM public.organization_interests oi
                        JOIN public.user_interests ui ON ui.interest_id = oi.interest_id
                        WHERE oi.organization_id = e.organization_id AND ui.user_id = :viewer
                    )) DESC,
                    """;
        sql += "e.event_start ASC, e.id ASC LIMIT :limit OFFSET :offset";
        var query = jdbc.sql(sql).param("cutoff", Timestamp.from(cutoff));
        if (recommendedFor != null) query = query.param("viewer", recommendedFor);
        if (start != null) query = query.param("start", Timestamp.from(start));
        if (end != null) query = query.param("end", Timestamp.from(end));
        if (!interestIds.isEmpty())
            query = query.param("interestIds", new SqlArrayValue("uuid", interestIds.toArray()));
        var rows =
                query.param("limit", pageable.getPageSize() + 1)
                        .param("offset", pageable.getOffset())
                        .query(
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
                                                RegistrationType.valueOf(
                                                        rs.getString("registration_type")),
                                                rs.getString("registration_url")))
                        .list();
        boolean hasNext = rows.size() > pageable.getPageSize();
        return new SliceImpl<>(
                hasNext ? rows.subList(0, pageable.getPageSize()) : rows, pageable, hasNext);
    }
}
