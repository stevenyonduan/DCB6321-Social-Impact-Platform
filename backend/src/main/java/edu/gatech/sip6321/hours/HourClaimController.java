package edu.gatech.sip6321.hours;

import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(produces = "application/json")
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class HourClaimController {
    private final HourClaimService service;

    public HourClaimController(HourClaimService service) {
        this.service = service;
    }

    @PostMapping(path = "/api/users/me/hours", consumes = "application/json")
    public ResponseEntity<HourClaimResponse> submit(
            @RequestHeader HttpHeaders headers, @RequestBody byte[] body) {
        return ResponseEntity.status(201)
                .cacheControl(CacheControl.noStore())
                .body(
                        service.submit(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                HourClaimJson.submit(body)));
    }

    @GetMapping("/api/users/me/hours")
    public ResponseEntity<HourClaimPage<HourClaimResponse>> mine(
            @RequestHeader HttpHeaders headers,
            @RequestParam MultiValueMap<String, String> params) {
        var q = query(params);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        service.mine(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                q.status(),
                                q.page(),
                                q.size()));
    }

    @GetMapping("/api/organizations/me/hours")
    public ResponseEntity<HourClaimPage<HourReviewResponse>> queue(
            @RequestHeader HttpHeaders headers,
            @RequestParam MultiValueMap<String, String> params) {
        var q = query(params);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        service.queue(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                q.status(),
                                q.page(),
                                q.size()));
    }

    @PatchMapping(
            path = "/api/organizations/me/hours/{claimId}/decision",
            consumes = "application/json")
    public ResponseEntity<HourReviewResponse> decide(
            @RequestHeader HttpHeaders headers,
            @PathVariable String claimId,
            @RequestBody byte[] body) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        service.decide(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                HourClaimJson.uuid(claimId),
                                HourClaimJson.decision(body)));
    }

    @GetMapping("/api/users/{userId}/volunteer-hours")
    public ResponseEntity<VerifiedHoursSummary> volunteerHours(
            @RequestHeader HttpHeaders headers, @PathVariable String userId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        service.volunteerHours(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                HourClaimJson.uuid(userId)));
    }

    @GetMapping("/api/organizations/{organizationId}/volunteer-hours")
    public ResponseEntity<VerifiedHoursSummary.OrganizationTotal> organizationHours(
            @RequestHeader HttpHeaders headers, @PathVariable String organizationId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        service.organizationHours(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                HourClaimJson.uuid(organizationId)));
    }

    private record Query(HourClaimStatus status, int page, int size) {}

    private Query query(MultiValueMap<String, String> params) {
        for (var e : params.entrySet())
            if (!Set.of("status", "page", "size").contains(e.getKey()) || e.getValue().size() != 1)
                throw HourClaimFailure.invalid();
        try {
            var status =
                    params.containsKey("status")
                            ? HourClaimStatus.valueOf(params.getFirst("status"))
                            : null;
            return new Query(
                    status,
                    number(params, "page", 0, 0, 10000),
                    number(params, "size", 20, 1, 100));
        } catch (IllegalArgumentException e) {
            throw HourClaimFailure.invalid();
        }
    }

    private int number(
            MultiValueMap<String, String> p, String key, int fallback, int min, int max) {
        if (!p.containsKey(key)) return fallback;
        String raw = p.getFirst(key);
        if (raw == null || !raw.matches("[0-9]+")) throw HourClaimFailure.invalid();
        int value = Integer.parseInt(raw);
        if (value < min || value > max) throw HourClaimFailure.invalid();
        return value;
    }
}
