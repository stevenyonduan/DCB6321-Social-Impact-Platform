package edu.gatech.sip6321.social;

import edu.gatech.sip6321.account.interests.InterestOption;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.SqlArrayValue;
import org.springframework.stereotype.Repository;

@Repository
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
class PostInterestRepository {
    private final JdbcClient jdbc;

    PostInterestRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Map<UUID, List<InterestOption>> list(Collection<UUID> ids) {
        if (ids.isEmpty()) return Map.of();
        var tags = new HashMap<UUID, List<InterestOption>>();
        jdbc.sql(
                        """
                        SELECT pi.post_id, i.id, i.name
                        FROM public.post_interests pi
                        JOIN public.interests i ON i.id = pi.interest_id
                        WHERE pi.post_id = ANY(:ids)
                        ORDER BY lower(i.name), i.id
                        """)
                .param("ids", new SqlArrayValue("uuid", ids.toArray()))
                .query(
                        rs -> {
                            var postId = rs.getObject("post_id", UUID.class);
                            var interest =
                                    new InterestOption(
                                            rs.getObject("id", UUID.class), rs.getString("name"));
                            tags.computeIfAbsent(postId, key -> new ArrayList<>()).add(interest);
                        });
        return tags;
    }

    // The caller holds the post lock or has just inserted the post in this transaction.
    void replace(UUID postId, Set<UUID> ids) {
        jdbc.sql("DELETE FROM public.post_interests WHERE post_id = :postId")
                .param("postId", postId)
                .update();
        if (ids.isEmpty()) return;
        jdbc.sql(
                        """
                        INSERT INTO public.post_interests (post_id, interest_id)
                        SELECT :postId, unnest(CAST(:ids AS uuid[]))
                        """)
                .param("postId", postId)
                .param("ids", new SqlArrayValue("uuid", ids.toArray()))
                .update();
    }
}
