package edu.gatech.sip6321.hours;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

public record VerifiedHoursSummary(BigDecimal totalHours, List<OrganizationHours> organizations) {
    public record OrganizationHours(
            UUID organizationId, String organizationName, BigDecimal hours) {}

    public record OrganizationTotal(BigDecimal totalHours) {}
}
