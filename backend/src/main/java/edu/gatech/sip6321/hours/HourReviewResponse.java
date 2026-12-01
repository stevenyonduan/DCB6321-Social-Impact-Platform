package edu.gatech.sip6321.hours;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

public record HourReviewResponse(
        @JsonUnwrapped HourClaimResponse claim,
        String volunteerFirstName,
        String volunteerLastName,
        boolean canReview) {
    @Override
    public String toString() {
        return "HourReviewResponse[redacted]";
    }
}
