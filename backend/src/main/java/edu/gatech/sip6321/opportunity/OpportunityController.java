package edu.gatech.sip6321.opportunity;

import jakarta.servlet.ServletException;
import java.io.IOException;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

@RestController
@RequestMapping("/api")
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class OpportunityController {
    private final OpportunityService opportunities;

    public OpportunityController(OpportunityService opportunities) {
        this.opportunities = opportunities;
    }

    @PostMapping(
            path = "/organizations/me/opportunities",
            consumes = "application/json",
            produces = "application/json")
    public ResponseEntity<OpportunityResponse> publish(
            @RequestHeader HttpHeaders headers, @RequestBody PublishOpportunityRequest request) {
        return ResponseEntity.status(201)
                .cacheControl(CacheControl.noStore())
                .body(opportunities.publish(headers.get(HttpHeaders.AUTHORIZATION), request));
    }

    @PostMapping(
            path = "/organizations/me/opportunities",
            consumes = "multipart/form-data",
            produces = "application/json")
    public ResponseEntity<OpportunityResponse> publishWithImage(
            @RequestHeader HttpHeaders headers,
            @RequestPart("details") PublishOpportunityRequest details,
            @RequestPart("image") MultipartFile image,
            MultipartHttpServletRequest request)
            throws IOException, ServletException {
        var parts = request.getParts();
        if ((!parts.isEmpty()
                        && (parts.size() != 2
                                || parts.stream()
                                                .filter(part -> part.getName().equals("details"))
                                                .count()
                                        != 1))
                || request.getFiles("image").size() != 1
                || request.getFiles("details").size() > 1
                || request.getMultiFileMap().keySet().stream()
                        .anyMatch(name -> !name.equals("image") && !name.equals("details"))
                || request.getParameterMap().entrySet().stream()
                        .anyMatch(
                                entry ->
                                        !entry.getKey().equals("details")
                                                || entry.getValue().length != 1
                                                || !request.getFiles("details").isEmpty())) {
            throw OpportunityFailure.invalid();
        }
        return ResponseEntity.status(201)
                .cacheControl(CacheControl.noStore())
                .body(
                        opportunities.publishWithImage(
                                headers.get(HttpHeaders.AUTHORIZATION), details, image));
    }

    @GetMapping("/opportunities/{eventId}/image")
    public ResponseEntity<byte[]> image(
            @RequestHeader HttpHeaders headers, @PathVariable UUID eventId) {
        var image = opportunities.image(headers.get(HttpHeaders.AUTHORIZATION), eventId);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .contentType(MediaType.parseMediaType(image.mediaType()))
                .header("X-Content-Type-Options", "nosniff")
                .body(image.bytes());
    }

    @GetMapping(
            path = "/organizations/{organizationId}/opportunities",
            produces = "application/json")
    public ResponseEntity<OpportunityPage> list(
            @RequestHeader HttpHeaders headers,
            @PathVariable UUID organizationId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        opportunities.list(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                organizationId,
                                page,
                                size));
    }
}
