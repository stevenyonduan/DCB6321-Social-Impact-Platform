package edu.gatech.sip6321.search;

import edu.gatech.sip6321.auth.MemberProfileResponse;
import edu.gatech.sip6321.opportunity.OpportunityCard;
import edu.gatech.sip6321.organization.OrganizationResponse;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class SearchController {
    private final SearchService search;

    SearchController(SearchService search) {
        this.search = search;
    }

    @GetMapping(path = "/api/search/people", produces = "application/json")
    public ResponseEntity<SearchPage<MemberProfileResponse>> people(
            @RequestHeader HttpHeaders headers,
            @RequestParam MultiValueMap<String, String> params) {
        return response(
                search.people(headers.get(HttpHeaders.AUTHORIZATION), SearchQuery.parse(params)));
    }

    @GetMapping(path = "/api/search/organizations", produces = "application/json")
    public ResponseEntity<SearchPage<OrganizationResponse>> organizations(
            @RequestHeader HttpHeaders headers,
            @RequestParam MultiValueMap<String, String> params) {
        return response(
                search.organizations(
                        headers.get(HttpHeaders.AUTHORIZATION), SearchQuery.parse(params)));
    }

    @GetMapping(path = "/api/search/opportunities", produces = "application/json")
    public ResponseEntity<SearchPage<OpportunityCard>> opportunities(
            @RequestHeader HttpHeaders headers,
            @RequestParam MultiValueMap<String, String> params) {
        return response(
                search.opportunities(
                        headers.get(HttpHeaders.AUTHORIZATION), SearchQuery.parse(params)));
    }

    private static <T> ResponseEntity<T> response(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
    }
}
