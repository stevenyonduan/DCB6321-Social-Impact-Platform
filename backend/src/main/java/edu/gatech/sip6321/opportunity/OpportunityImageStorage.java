package edu.gatech.sip6321.opportunity;

import edu.gatech.sip6321.social.SocialFailure;
import edu.gatech.sip6321.social.SupabaseImageObjects;
import edu.gatech.sip6321.social.ValidatedImage;
import jakarta.annotation.PreDestroy;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
class OpportunityImageStorage {
    private final String prefix;
    private final Pattern managedReference;
    private final Optional<SupabaseImageObjects> objects;

    OpportunityImageStorage(Environment env) {
        String bucket = env.getProperty("SIP_EVENT_STORAGE_BUCKET", "event-images");
        boolean enabled = env.getProperty("SIP_STORAGE_ENABLED", Boolean.class, false);
        if (enabled
                && (!bucket.matches("[a-zA-Z0-9_-]{1,100}")
                        || bucket.equals(env.getProperty("SIP_STORAGE_BUCKET", ""))
                        || bucket.equals(
                                env.getProperty("SIP_AVATAR_STORAGE_BUCKET", "profile-avatars")))) {
            throw new IllegalStateException(
                    "SIP_EVENT_STORAGE_BUCKET must name a separate private event image bucket.");
        }
        prefix = bucket + "/events/";
        managedReference =
                Pattern.compile(
                        Pattern.quote(prefix)
                                + "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(jpg|png)");
        objects = enabled ? Optional.of(SupabaseImageObjects.configured(env)) : Optional.empty();
    }

    record Photo(byte[] bytes, String mediaType) {}

    String upload(ValidatedImage image) {
        String reference = prefix + UUID.randomUUID() + "." + image.extension();
        objects.orElseThrow(SocialFailure::storage).upload(reference, image);
        return reference;
    }

    Photo download(String reference) {
        if (reference == null || !managedReference.matcher(reference).matches())
            throw OpportunityFailure.imageMissing();
        String mediaType = reference.endsWith(".png") ? "image/png" : "image/jpeg";
        return new Photo(
                objects.orElseThrow(SocialFailure::storage).download(reference, mediaType),
                mediaType);
    }

    void delete(String reference) {
        objects.orElseThrow(SocialFailure::storage).delete(reference);
    }

    @PreDestroy
    void close() {
        objects.ifPresent(SupabaseImageObjects::close);
    }
}
