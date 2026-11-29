package edu.gatech.sip6321.opportunity;

import java.util.List;

public record OpportunityListingPage(
        List<OpportunityCard> items, int page, int size, boolean hasNext) {
    public OpportunityListingPage {
        items = List.copyOf(items);
    }
}
