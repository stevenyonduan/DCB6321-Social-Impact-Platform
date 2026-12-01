package edu.gatech.sip6321.hours;

import static edu.gatech.sip6321.hours.SubmitHourClaimRequestTest.bytes;
import static org.assertj.core.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ReviewHourClaimRequestTest {
    @ParameterizedTest
    @ValueSource(strings = {"APPROVED", "DENIED"})
    void allowed(String status) {
        assertThat(HourClaimJson.decision(bytes("{\"status\":\"" + status + "\"}")).status())
                .isEqualTo(HourClaimStatus.valueOf(status));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{}",
                "null",
                "[]",
                "{\"status\":null}",
                "{\"status\":1}",
                "{\"status\":\"PENDING\"}",
                "{\"status\":\"approved\"}",
                "{\"status\":\"APPROVED\",\"verifiedBy\":null}",
                "{\"status\":\"APPROVED\",\"status\":\"DENIED\"}",
                "{\"status\":\"DENIED\"} {}"
            })
    void invalid(String body) {
        assertThatThrownBy(() -> HourClaimJson.decision(bytes(body)))
                .isInstanceOf(HourClaimFailure.class);
    }

    @Test
    void invalidJavaRequests() {
        assertThatThrownBy(() -> new ReviewHourClaimRequest(null))
                .isInstanceOf(HourClaimFailure.class);
        assertThatThrownBy(() -> new ReviewHourClaimRequest(HourClaimStatus.PENDING))
                .isInstanceOf(HourClaimFailure.class);
    }
}
