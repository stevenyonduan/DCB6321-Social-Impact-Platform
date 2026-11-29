package edu.gatech.sip6321.social;

import jakarta.persistence.LockModeType;
import java.util.*;
import org.springframework.data.domain.*;
import org.springframework.data.jpa.repository.*;

public interface PostRepository extends JpaRepository<Post, UUID> {
    String VIEW =
            """
        select new edu.gatech.sip6321.social.PostResponse(p.id,p.authorId,p.organizationId,
        p.textContent,p.imageReference,p.createdAt,p.updatedAt,
        (select count(i) from PostInteraction i where i.postId=p.id and i.interactionType='LIKE'),
        (select count(c) from PostComment c where c.postId=p.id),
        (select count(i) from PostInteraction i where i.postId=p.id and i.userId=:user and i.interactionType='LIKE') > 0,
        (select count(i) from PostInteraction i where i.postId=p.id and i.userId=:user and i.interactionType='SAVE') > 0, a.firstName,a.lastName,a.avatarUrl,o.name)
        from Post p join User a on a.id=p.authorId
        left join Organization o on o.id=p.organizationId
        """;

    @Query(VIEW + " order by p.createdAt desc,p.id desc")
    Slice<PostResponse> feed(UUID user, Pageable pageable);

    @Query(VIEW + " where p.id=:id")
    Optional<PostResponse> view(UUID user, UUID id);

    @Query(
            VIEW
                    + " join PostInteraction s on s.postId=p.id and s.userId=:user and s.interactionType='SAVE' order by s.createdAt desc,p.id desc")
    Slice<PostResponse> saved(UUID user, Pageable pageable);

    // Serialize all per-post writes with deletion; child inserts cannot race the existence check.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from Post p where p.id=:id")
    Optional<Post> lock(UUID id);
}
