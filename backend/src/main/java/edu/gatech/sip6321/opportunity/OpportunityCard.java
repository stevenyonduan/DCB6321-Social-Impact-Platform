package edu.gatech.sip6321.opportunity;

import java.time.Instant;
import java.util.UUID;

/** Public discovery fields; deliberately excludes the acting creator and management details. */
public record OpportunityCard(
        UUID id,
        UUID organizationId,
        String organizationName,
        String title,
        String description,
        String imageUrl,
        Instant eventStart,
        Instant eventEnd,
        String location,
        RegistrationType registrationType,
        String registrationUrl) {}
