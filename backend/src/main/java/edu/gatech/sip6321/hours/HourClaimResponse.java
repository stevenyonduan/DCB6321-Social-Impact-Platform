package edu.gatech.sip6321.hours;

import java.math.BigDecimal;
import java.time.*;
import java.util.UUID;

public record HourClaimResponse(
        UUID id,
        UUID volunteerId,
        UUID organizationId,
        String organizationName,
        UUID eventId,
        String eventTitle,
        LocalDate workDate,
        BigDecimal hours,
        String description,
        HourClaimStatus status,
        UUID verifiedBy,
        Instant submittedAt,
        Instant decidedAt) {
    @Override
    public String toString() {
        return "HourClaimResponse[redacted]";
    }
}
