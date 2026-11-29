package edu.gatech.sip6321.account.follows;

import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Backend-only junction access, following the interest repository's JDBC pattern. */
@Repository
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class FollowRepository {
    // Identifiers come only from this closed set, never from request data.
    enum Scope {
        USER("user_follows", "followed_user_id"),
        ORGANIZATION("organization_follows", "organization_id");

        final String table;
        final String targetColumn;

        Scope(String table, String targetColumn) {
            this.table = table;
            this.targetColumn = targetColumn;
        }
    }

    private final JdbcClient jdbc;

    public FollowRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    int insertIfAbsent(Scope scope, UUID follower, UUID target) {
        // A targeted conflict clause leaves FK/CHECK/other failures visible to the safe handler.
        return jdbc.sql(
                        """
                INSERT INTO public.%s (follower_user_id, %s) VALUES (:follower, :target)
                ON CONFLICT (follower_user_id, %s) DO NOTHING
                """
                                .formatted(scope.table, scope.targetColumn, scope.targetColumn))
                .param("follower", follower)
                .param("target", target)
                .update();
    }

    int delete(Scope scope, UUID follower, UUID target) {
        return jdbc.sql(
                        "DELETE FROM public.%s WHERE follower_user_id = :follower AND %s = :target"
                                .formatted(scope.table, scope.targetColumn))
                .param("follower", follower)
                .param("target", target)
                .update();
    }

    boolean exists(Scope scope, UUID follower, UUID target) {
        return jdbc.sql(
                        "SELECT EXISTS (SELECT 1 FROM public.%s WHERE follower_user_id = :follower AND %s = :target)"
                                .formatted(scope.table, scope.targetColumn))
                .param("follower", follower)
                .param("target", target)
                .query(Boolean.class)
                .single();
    }
}
