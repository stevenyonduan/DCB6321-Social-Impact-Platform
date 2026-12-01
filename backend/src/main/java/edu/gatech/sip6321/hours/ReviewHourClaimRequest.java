package edu.gatech.sip6321.hours;

public record ReviewHourClaimRequest(HourClaimStatus status) {
    public ReviewHourClaimRequest {
        if (status == null || status == HourClaimStatus.PENDING) throw HourClaimFailure.decision();
    }
}
