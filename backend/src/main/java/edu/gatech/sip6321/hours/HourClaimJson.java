package edu.gatech.sip6321.hours;

import java.time.*;
import java.util.*;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

/** Feature-local strict parsing; global JSON behavior is unchanged. */
final class HourClaimJson {
    private static final ObjectMapper JSON =
            JsonMapper.builder()
                    .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                    .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                    .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .build();

    private HourClaimJson() {}

    static JsonNode object(byte[] body, Set<String> fields) {
        try {
            if (body == null || body.length == 0) throw HourClaimFailure.invalid();
            var node = JSON.readTree(body);
            if (node == null || !node.isObject()) throw HourClaimFailure.invalid();
            for (String field : node.propertyNames())
                if (!fields.contains(field)) throw HourClaimFailure.invalid();
            return node;
        } catch (HourClaimFailure e) {
            throw e;
        } catch (RuntimeException e) {
            throw HourClaimFailure.invalid();
        }
    }

    static SubmitHourClaimRequest submit(byte[] body) {
        var n =
                object(
                        body,
                        Set.of("organizationId", "eventId", "workDate", "hours", "description"));
        LocalDate date;
        try {
            String value = text(n, "workDate");
            if (value == null || !value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))
                throw HourClaimFailure.date();
            date = LocalDate.parse(value);
        } catch (DateTimeException e) {
            throw HourClaimFailure.date();
        }
        var hours = n.get("hours");
        if (hours == null || !hours.isNumber()) throw HourClaimFailure.hours();
        try {
            return new SubmitHourClaimRequest(
                    uuid(text(n, "organizationId")),
                    uuid(text(n, "eventId")),
                    date,
                    hours.decimalValue(),
                    text(n, "description"));
        } catch (NumberFormatException e) {
            throw HourClaimFailure.hours();
        }
    }

    static ReviewHourClaimRequest decision(byte[] body) {
        var n = object(body, Set.of("status"));
        try {
            return new ReviewHourClaimRequest(HourClaimStatus.valueOf(text(n, "status")));
        } catch (IllegalArgumentException | NullPointerException e) {
            throw HourClaimFailure.decision();
        }
    }

    static UUID uuid(String value) {
        if (value == null) return null;
        if (!value.matches(
                "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
            throw HourClaimFailure.invalid();
        return UUID.fromString(value);
    }

    private static String text(JsonNode node, String field) {
        var value = node.get(field);
        if (value == null || value.isNull()) return null;
        if (!value.isString()) {
            if (field.equals("workDate")) throw HourClaimFailure.date();
            if (field.equals("description")) throw HourClaimFailure.description();
            if (field.equals("status")) throw HourClaimFailure.decision();
            throw HourClaimFailure.invalid();
        }
        return value.asString();
    }
}
