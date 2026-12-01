package edu.gatech.sip6321.hours;

import edu.gatech.sip6321.auth.ProfileFailure;
import edu.gatech.sip6321.organization.OrganizationFailure;
import java.math.BigDecimal;
import java.sql.*;
import java.time.*;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class HourClaimRepository {
    private final JdbcClient jdbc;

    HourClaimRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private static final String SELECT =
            """
        SELECT h.*, o.name AS organization_name, e.title AS event_title,
               u.first_name, u.last_name
        FROM public.logged_hours h
        JOIN public.organizations o ON o.id = h.organization_id
        JOIN public.users u ON u.id = h.volunteer_id
        LEFT JOIN public.events e ON e.id = h.event_id
        """;

    record EventWindow(UUID organizationId, Instant start, Instant end) {}

    record Row(HourClaimResponse claim, String firstName, String lastName) {
        HourReviewResponse review(UUID reviewer) {
            return new HourReviewResponse(
                    claim,
                    firstName,
                    lastName,
                    claim.status() == HourClaimStatus.PENDING
                            && !claim.volunteerId().equals(reviewer));
        }
    }

    void requireOrganization(UUID id) {
        if (jdbc.sql("SELECT id FROM public.organizations WHERE id=:id FOR KEY SHARE")
                .param("id", id)
                .query(UUID.class)
                .optional()
                .isEmpty())
            throw HourClaimFailure.of(404, "ORGANIZATION_NOT_FOUND", "Organization not found.");
    }

    EventWindow lockEvent(UUID id) {
        return jdbc.sql(
                        "SELECT organization_id, event_start, event_end FROM public.events WHERE id=:id FOR SHARE")
                .param("id", id)
                .query(
                        (r, n) ->
                                new EventWindow(
                                        r.getObject(1, UUID.class),
                                        r.getTimestamp(2).toInstant(),
                                        r.getTimestamp(3).toInstant()))
                .optional()
                .orElseThrow(() -> HourClaimFailure.of(404, "EVENT_NOT_FOUND", "Event not found."));
    }

    void lockManager(UUID user, UUID organization) {
        if (jdbc.sql(
                        """
                SELECT id FROM public.users WHERE id=:user AND organization_id=:organization
                  AND organization_role IN ('OWNER','ADMIN') FOR SHARE
                """)
                .param("user", user)
                .param("organization", organization)
                .query(UUID.class)
                .optional()
                .isEmpty()) throw OrganizationFailure.forbidden();
    }

    HourClaimResponse insert(UUID volunteer, SubmitHourClaimRequest request, Instant time) {
        UUID id =
                jdbc.sql(
                                """
                INSERT INTO public.logged_hours(volunteer_id,organization_id,event_id,work_date,hours,description,status,submitted_at)
                VALUES (:volunteer,:organization,:event,:date,:hours,:description,'PENDING',:time) RETURNING id
                """)
                        .param("volunteer", volunteer)
                        .param("organization", request.organizationId())
                        .param("event", request.eventId(), Types.OTHER)
                        .param("date", request.workDate())
                        .param("hours", request.hours())
                        .param("description", request.description())
                        .param("time", Timestamp.from(time))
                        .query(UUID.class)
                        .single();
        return find(id).claim();
    }

    private Row find(UUID id) {
        return jdbc.sql(SELECT + " WHERE h.id=:id").param("id", id).query(this::row).single();
    }

    Row lockClaim(UUID id, UUID organization) {
        // Lock only the claim, not nullable joined rows or unrelated account/organization rows.
        return jdbc.sql(
                        SELECT
                                + " WHERE h.id=:id AND h.organization_id=:organization FOR UPDATE OF h")
                .param("id", id)
                .param("organization", organization)
                .query(this::row)
                .optional()
                .orElseThrow(HourClaimFailure::missing);
    }

    Row decide(UUID id, UUID organization, UUID reviewer, HourClaimStatus decision, Instant time) {
        int count =
                jdbc.sql(
                                """
                UPDATE public.logged_hours SET status=:status,verified_by=:reviewer,updated_at=:time
                WHERE id=:id AND organization_id=:organization AND status='PENDING' AND volunteer_id<>:reviewer
                """)
                        .param("status", decision.name())
                        .param("reviewer", reviewer)
                        .param("time", Timestamp.from(time))
                        .param("id", id)
                        .param("organization", organization)
                        .update();
        if (count != 1) throw HourClaimFailure.conflict();
        return find(id);
    }

    List<Row> list(UUID scope, boolean organization, HourClaimStatus status, int page, int size) {
        String where =
                organization ? " WHERE h.organization_id=:scope" : " WHERE h.volunteer_id=:scope";
        String filter = status == null ? "" : " AND h.status=:status";
        String order =
                organization
                        ? " ORDER BY h.submitted_at ASC,h.id ASC"
                        : " ORDER BY h.submitted_at DESC,h.id DESC";
        var query =
                jdbc.sql(SELECT + where + filter + order + " LIMIT :limit OFFSET :offset")
                        .param("scope", scope)
                        .param("limit", size + 1)
                        .param("offset", (long) page * size);
        if (status != null) query.param("status", status.name());
        return query.query(this::row).list();
    }

    VerifiedHoursSummary volunteerHours(UUID volunteer) {
        var rows =
                jdbc.sql(
                                """
                                SELECT o.id, o.name, COALESCE(SUM(h.hours), 0) AS hours
                                FROM public.users u
                                LEFT JOIN public.logged_hours h
                                  ON h.volunteer_id = u.id AND h.status = 'APPROVED'
                                LEFT JOIN public.organizations o ON o.id = h.organization_id
                                WHERE u.id = :volunteer
                                GROUP BY o.id, o.name
                                ORDER BY hours DESC, lower(o.name), o.id
                                """)
                        .param("volunteer", volunteer)
                        .query(
                                (r, n) ->
                                        new VerifiedHoursSummary.OrganizationHours(
                                                r.getObject("id", UUID.class),
                                                r.getString("name"),
                                                r.getBigDecimal("hours")))
                        .list();
        if (rows.isEmpty()) throw ProfileFailure.memberMissing();

        // An existing member with no verified hours has one row with no organization.
        var organizations = rows.stream().filter(row -> row.organizationId() != null).toList();
        BigDecimal total =
                organizations.stream()
                        .map(VerifiedHoursSummary.OrganizationHours::hours)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
        return new VerifiedHoursSummary(total, organizations);
    }

    VerifiedHoursSummary.OrganizationTotal organizationHours(UUID organization) {
        var total =
                jdbc.sql(
                                """
                                SELECT COALESCE(SUM(h.hours), 0)
                                FROM public.organizations o
                                LEFT JOIN public.logged_hours h
                                  ON h.organization_id = o.id AND h.status = 'APPROVED'
                                WHERE o.id = :organization
                                GROUP BY o.id
                                """)
                        .param("organization", organization)
                        .query(BigDecimal.class)
                        .optional()
                        .orElseThrow(OrganizationFailure::missing);
        return new VerifiedHoursSummary.OrganizationTotal(total);
    }

    private Row row(ResultSet r, int n) throws SQLException {
        Timestamp decided = r.getTimestamp("updated_at");
        var claim =
                new HourClaimResponse(
                        r.getObject("id", UUID.class),
                        r.getObject("volunteer_id", UUID.class),
                        r.getObject("organization_id", UUID.class),
                        r.getString("organization_name"),
                        r.getObject("event_id", UUID.class),
                        r.getString("event_title"),
                        r.getObject("work_date", LocalDate.class),
                        r.getBigDecimal("hours"),
                        r.getString("description"),
                        HourClaimStatus.valueOf(r.getString("status")),
                        r.getObject("verified_by", UUID.class),
                        r.getTimestamp("submitted_at").toInstant(),
                        decided == null ? null : decided.toInstant());
        return new Row(claim, r.getString("first_name"), r.getString("last_name"));
    }
}
