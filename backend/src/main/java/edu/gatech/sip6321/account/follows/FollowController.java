package edu.gatech.sip6321.account.follows;

import static edu.gatech.sip6321.account.follows.FollowRepository.Scope.*;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(produces = "application/json")
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class FollowController {
    private final FollowService follows;

    public FollowController(FollowService follows) {
        this.follows = follows;
    }

    @PutMapping("/api/users/{userId}/follow")
    public ResponseEntity<Void> followUser(
            @RequestHeader HttpHeaders headers, @PathVariable String userId) {
        follows.follow(headers.get(HttpHeaders.AUTHORIZATION), userId, USER);
        return success();
    }

    @DeleteMapping("/api/users/{userId}/follow")
    public ResponseEntity<Void> unfollowUser(
            @RequestHeader HttpHeaders headers, @PathVariable String userId) {
        follows.unfollow(headers.get(HttpHeaders.AUTHORIZATION), userId, USER);
        return success();
    }

    @GetMapping("/api/users/{userId}/follow")
    public ResponseEntity<FollowStatusResponse> userStatus(
            @RequestHeader HttpHeaders headers, @PathVariable String userId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(follows.status(headers.get(HttpHeaders.AUTHORIZATION), userId, USER));
    }

    @PutMapping("/api/organizations/{organizationId}/follow")
    public ResponseEntity<Void> followOrganization(
            @RequestHeader HttpHeaders headers, @PathVariable String organizationId) {
        follows.follow(headers.get(HttpHeaders.AUTHORIZATION), organizationId, ORGANIZATION);
        return success();
    }

    @DeleteMapping("/api/organizations/{organizationId}/follow")
    public ResponseEntity<Void> unfollowOrganization(
            @RequestHeader HttpHeaders headers, @PathVariable String organizationId) {
        follows.unfollow(headers.get(HttpHeaders.AUTHORIZATION), organizationId, ORGANIZATION);
        return success();
    }

    @GetMapping("/api/organizations/{organizationId}/follow")
    public ResponseEntity<FollowStatusResponse> organizationStatus(
            @RequestHeader HttpHeaders headers, @PathVariable String organizationId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        follows.status(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                organizationId,
                                ORGANIZATION));
    }

    private ResponseEntity<Void> success() {
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
}
