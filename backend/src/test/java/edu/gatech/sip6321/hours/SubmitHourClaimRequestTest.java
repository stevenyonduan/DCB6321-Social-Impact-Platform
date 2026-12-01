package edu.gatech.sip6321.hours;

import static org.assertj.core.api.Assertions.*;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SubmitHourClaimRequestTest {
    static final UUID ORG = UUID.randomUUID();

    static SubmitHourClaimRequest request(String hours, String text) {
        return new SubmitHourClaimRequest(
                ORG,
                null,
                LocalDate.of(2026, 11, 29),
                hours == null ? null : new BigDecimal(hours),
                text);
    }

    static byte[] bytes(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    static String json(String fields) {
        return "{\"organizationId\":\""
                + ORG
                + "\",\"workDate\":\"2026-11-29\",\"hours\":3.50,\"description\":\"Helped\""
                + fields
                + "}";
    }

    @ParameterizedTest
    @ValueSource(strings = {"0.01", "24.00", "1", "3.50"})
    void exactAmountsAndTrimmedEvidence(String amount) {
        assertThat(request(amount, "  Helped\nwith food\t \n").description())
                .isEqualTo("Helped\nwith food");
        assertThat(request(amount, "😀".repeat(2000)).hours()).isEqualByComparingTo(amount);
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-1", "24.01", "0.001", "1.000", "NaN", "Infinity"})
    void invalidAmounts(String amount) {
        assertThatThrownBy(() -> request(amount, "Helped"))
                .isInstanceOfAny(HourClaimFailure.class, NumberFormatException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  ", "\u00a0", "\u0000", "a\u0001", "a\u007f", "\ud800"})
    void invalidEvidence(String description) {
        assertThatThrownBy(() -> request("1", description)).isInstanceOf(HourClaimFailure.class);
    }

    @Test
    void missingAndOversized() {
        assertThatThrownBy(() -> request(null, "ok")).isInstanceOf(HourClaimFailure.class);
        assertThatThrownBy(() -> request("1", null)).isInstanceOf(HourClaimFailure.class);
        assertThatThrownBy(() -> request("1", "😀".repeat(2001)))
                .isInstanceOf(HourClaimFailure.class);
        assertThatThrownBy(
                        () ->
                                new SubmitHourClaimRequest(
                                        null, null, LocalDate.now(), BigDecimal.ONE, "ok"))
                .isInstanceOf(HourClaimFailure.class);
        assertThatThrownBy(() -> new SubmitHourClaimRequest(ORG, null, null, BigDecimal.ONE, "ok"))
                .isInstanceOf(HourClaimFailure.class);
    }

    @Test
    void omittedAndNullEventAreStandalone() {
        assertThat(HourClaimJson.submit(bytes(json(""))).eventId()).isNull();
        assertThat(HourClaimJson.submit(bytes(json(",\"eventId\":null"))).eventId()).isNull();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                ",\"volunteerId\":null",
                ",\"verifiedBy\":null",
                ",\"status\":\"APPROVED\"",
                ",\"submittedAt\":null",
                ",\"hours\":2",
                ",\"eventId\":\"1-1-1-1-1\""
            })
    void protectedDuplicateAndMalformedFields(String extra) {
        assertThatThrownBy(() -> HourClaimJson.submit(bytes(json(extra))))
                .isInstanceOf(HourClaimFailure.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"2026-02-29", "2026-1-01", "2026-11-29T00:00:00Z", "0000-01-01"})
    void strictDates(String date) {
        assertThatThrownBy(() -> HourClaimJson.submit(bytes(json("").replace("2026-11-29", date))))
                .isInstanceOf(HourClaimFailure.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "\"1.5\"", "true", "NaN", "1.001", "1.000", "3.500"})
    void invalidJsonAmounts(String value) {
        assertThatThrownBy(() -> HourClaimJson.submit(bytes(json("").replace("3.50", value))))
                .isInstanceOf(HourClaimFailure.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"null", "[]", "{}", "{", "{} {}"})
    void malformedObjects(String body) {
        assertThatThrownBy(() -> HourClaimJson.submit(bytes(body)))
                .isInstanceOf(HourClaimFailure.class);
    }
}
