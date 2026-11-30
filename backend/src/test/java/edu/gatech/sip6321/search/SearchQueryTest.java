package edu.gatech.sip6321.search;

import static org.assertj.core.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import org.springframework.util.LinkedMultiValueMap;

class SearchQueryTest {
    @Test
    void normalizesEverySupportedWhitespace() {
        for (int cp : SearchQuery.WHITESPACE.codePoints().toArray()) {
            String ws = Character.toString(cp);
            assertThat(SearchQuery.normalize(ws + "PARK" + ws + ws + "Cleanup" + ws))
                    .isEqualTo("park cleanup");
        }
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   ", "\u0000", "hello\u0001world", "\u007f", "\ud800"})
    void rejectsInvalidText(String value) {
        assertThatThrownBy(() -> SearchQuery.normalize(value)).isInstanceOf(SearchFailure.class);
    }

    @Test
    void boundsUnicodeCodePointsAndRawProcessing() {
        assertThat(SearchQuery.normalize("😀".repeat(200))).isEqualTo("😀".repeat(200));
        assertThatThrownBy(() -> SearchQuery.normalize("😀".repeat(201)))
                .isInstanceOf(SearchFailure.class);
        assertThatThrownBy(() -> SearchQuery.normalize(" ".repeat(4097) + "a"))
                .isInstanceOf(SearchFailure.class);
        assertThatThrownBy(() -> SearchQuery.normalize("İ".repeat(101)))
                .isInstanceOf(SearchFailure.class);
    }

    @Test
    void defaultsAndBoundaries() {
        var params = new LinkedMultiValueMap<String, String>();
        params.add("q", " Park Cleanup ");
        assertThat(SearchQuery.parse(params)).isEqualTo(new SearchQuery("park cleanup", 0, 20));
        params.set("page", "10000");
        params.set("size", "100");
        assertThat(SearchQuery.parse(params).page()).isEqualTo(10000);
    }

    @ParameterizedTest
    @ValueSource(strings = {"-1", "10001", "2147483648", "abc", "", "1.0"})
    void rejectsBadPages(String value) {
        var params = new LinkedMultiValueMap<String, String>();
        params.add("q", "a");
        params.add("page", value);
        assertThatThrownBy(() -> SearchQuery.parse(params)).isInstanceOf(SearchFailure.class);
    }

    @Test
    void rejectsDuplicateValues() {
        for (String key : new String[] {"q", "page", "size"}) {
            var params = new LinkedMultiValueMap<String, String>();
            params.add("q", "a");
            params.add(key, "1");
            params.add(key, "1");
            assertThatThrownBy(() -> SearchQuery.parse(params)).isInstanceOf(SearchFailure.class);
        }
    }
}
