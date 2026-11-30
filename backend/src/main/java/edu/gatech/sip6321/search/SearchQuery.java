package edu.gatech.sip6321.search;

import java.util.Locale;
import org.springframework.util.MultiValueMap;

record SearchQuery(String text, int page, int size) {
    // Unicode White_Space, explicitly shared with PostgreSQL (not locale-dependent regex classes).
    static final String WHITESPACE =
            "\t\n\013\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";

    static SearchQuery parse(MultiValueMap<String, String> params) {
        for (String key : new String[] {"q", "page", "size"}) {
            if (params.containsKey(key) && params.get(key).size() != 1) throw new SearchFailure();
        }
        return new SearchQuery(
                normalize(params.getFirst("q")),
                integer(params.getFirst("page"), 0, 0, 10000),
                integer(params.getFirst("size"), 20, 1, 100));
    }

    static String normalize(String raw) {
        // Bound raw work independently of the normalized 200-code-point limit.
        if (raw == null || raw.length() > 4096) throw new SearchFailure();
        var result = new StringBuilder();
        boolean space = false;
        for (int i = 0; i < raw.length(); ) {
            int cp = raw.codePointAt(i);
            i += Character.charCount(cp);
            if (WHITESPACE.indexOf(cp) >= 0) {
                space = !result.isEmpty();
            } else {
                if (Character.isISOControl(cp) || Character.getType(cp) == Character.SURROGATE)
                    throw new SearchFailure();
                if (space) result.append(' ');
                result.appendCodePoint(cp);
                space = false;
            }
        }
        String text = result.toString().toLowerCase(Locale.ROOT);
        if (text.isEmpty() || text.codePointCount(0, text.length()) > 200)
            throw new SearchFailure();
        return text;
    }

    private static int integer(String value, int fallback, int min, int max) {
        if (value == null) return fallback;
        try {
            if (!value.matches("[0-9]{1,10}")) throw new SearchFailure();
            int number = Integer.parseInt(value);
            if (number < min || number > max) throw new SearchFailure();
            return number;
        } catch (NumberFormatException ignored) {
            throw new SearchFailure();
        }
    }

    @Override
    public String toString() {
        return "SearchQuery[redacted]";
    }
}
