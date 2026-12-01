package edu.gatech.sip6321.hours;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

public record SubmitHourClaimRequest(
        UUID organizationId,
        UUID eventId,
        LocalDate workDate,
        BigDecimal hours,
        String description) {
    public SubmitHourClaimRequest {
        if (organizationId == null) throw HourClaimFailure.invalid();
        if (workDate == null || workDate.getYear() < 1 || workDate.getYear() > 9999)
            throw HourClaimFailure.date();
        if (hours == null
                || hours.scale() > 2
                || hours.compareTo(new BigDecimal("0.01")) < 0
                || hours.compareTo(new BigDecimal("24.00")) > 0) throw HourClaimFailure.hours();
        if (description == null) throw HourClaimFailure.description();
        int start = 0, end = description.length();
        while (start < end && whitespace(description.codePointAt(start)))
            start += Character.charCount(description.codePointAt(start));
        while (end > start && whitespace(description.codePointBefore(end)))
            end -= Character.charCount(description.codePointBefore(end));
        description = description.substring(start, end);
        if (description.isEmpty()
                || description
                        .codePoints()
                        .allMatch(c -> Character.isWhitespace(c) || Character.isSpaceChar(c))
                || description.codePointCount(0, description.length()) > 2000
                || description
                        .codePoints()
                        .anyMatch(
                                c ->
                                        (Character.isISOControl(c)
                                                        && c != '\n'
                                                        && c != '\r'
                                                        && c != '\t')
                                                || (c >= 0xd800 && c <= 0xdfff)))
            throw HourClaimFailure.description();
    }

    private static boolean whitespace(int codePoint) {
        return Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint);
    }

    @Override
    public String toString() {
        return "SubmitHourClaimRequest[redacted]";
    }
}
