package edu.gatech.sip6321.social;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/** Explicit allowlist and presence handling: a missing field differs from JSON null. */
final class SocialBody {
    private SocialBody() {}

    static String text(JsonNode node, String field) {
        if (node == null || !node.isObject()) throw SocialFailure.invalid();
        for (var name : node.propertyNames())
            if (!name.equals(field)) throw SocialFailure.invalid();
        return readText(node.get(field));
    }

    static PostFields post(JsonNode node) {
        if (node == null || !node.isObject()) throw SocialFailure.invalid();
        for (var name : node.propertyNames())
            if (!name.equals("textContent") && !name.equals("interestIds"))
                throw SocialFailure.invalid();
        var ids = node.get("interestIds");
        Set<UUID> interests = null;
        if (ids != null) {
            if (!ids.isArray()) throw SocialFailure.invalid();
            var selections = new HashSet<UUID>();
            for (var id : ids) {
                if (!id.isString()) throw SocialFailure.invalid();
                selections.add(interestId(id.asString()));
            }
            interests = Set.copyOf(selections);
        }
        return new PostFields(
                node.has("textContent"), readText(node.get("textContent")), interests);
    }

    static Set<UUID> interestIds(String value) {
        if (value == null) return Set.of();
        var result = new HashSet<UUID>();
        for (var part : value.split(",", -1)) result.add(interestId(part));
        return Set.copyOf(result);
    }

    private static UUID interestId(String value) {
        if (value.length() != 36) throw SocialFailure.invalid();
        try {
            UUID id = UUID.fromString(value);
            if (!id.toString().equalsIgnoreCase(value)) throw SocialFailure.invalid();
            return id;
        } catch (IllegalArgumentException e) {
            throw SocialFailure.invalid();
        }
    }

    record PostFields(boolean textSupplied, String textContent, Set<UUID> interestIds) {
        Set<UUID> initialInterestIds() {
            return interestIds == null ? Set.of() : interestIds;
        }
    }

    private static String readText(JsonNode value) {
        if (value == null || value.isNull()) return null;
        if (!value.isString()) throw SocialFailure.invalid();
        return SocialText.validate(value.asString());
    }
}
