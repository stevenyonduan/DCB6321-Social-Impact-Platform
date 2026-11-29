package edu.gatech.sip6321.social;

import java.util.*;
import org.springframework.data.domain.*;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface CommentRepository extends JpaRepository<PostComment, UUID> {
    String VIEW =
            """
        select new edu.gatech.sip6321.social.PostComment$CommentResponse(
        c.id,c.postId,c.authorId,c.content,c.createdAt,a.firstName,a.lastName,a.avatarUrl)
        from PostComment c join User a on a.id=c.authorId
        """;

    @Query(VIEW + " where c.postId=:postId order by c.createdAt asc,c.id asc")
    Slice<PostComment.CommentResponse> views(UUID postId, Pageable pageable);

    @Query(VIEW + " where c.id=:id")
    Optional<PostComment.CommentResponse> view(UUID id);

    Optional<PostComment> findByIdAndPostId(UUID id, UUID postId);
}
