package edu.gatech.sip6321.opportunity;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class OpportunityDiscoveryController {
    private final OpportunityDiscoveryService opportunities;

    OpportunityDiscoveryController(OpportunityDiscoveryService opportunities) {
        this.opportunities = opportunities;
    }

    @GetMapping(path = "/api/opportunities", produces = "application/json")
    public ResponseEntity<OpportunityListingPage> list(
            @RequestHeader HttpHeaders headers,
            @RequestParam(required = false) String startDate,
            @RequestParam(required = false) String endDate,
            @RequestParam(required = false) String interestIds,
            @RequestParam(required = false) String sort,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(
                        opportunities.list(
                                headers.get(HttpHeaders.AUTHORIZATION),
                                startDate,
                                endDate,
                                interestIds,
                                sort,
                                page,
                                size));
    }
}
