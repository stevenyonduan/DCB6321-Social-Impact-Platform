package edu.gatech.sip6321.social;

import jakarta.servlet.ServletException;
import java.io.IOException;
import java.util.HashSet;
import java.util.Set;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

public final class ImageMultipart {
    private ImageMultipart() {}

    public static MultipartFile read(MultipartHttpServletRequest request, boolean allowPostFields)
            throws IOException, ServletException {
        var fields = allowPostFields ? Set.of("textContent", "interestIds") : Set.of();
        // Inspect raw parts too: duplicate files/fields and file-like protected fields all fail.
        var seen = new HashSet<String>();
        for (var part : request.getParts()) {
            String name = part.getName();
            if (!seen.add(name) || !(name.equals("image") || fields.contains(name)))
                throw SocialFailure.invalid();
            if (fields.contains(name)) {
                if (part.getSubmittedFileName() != null) throw SocialFailure.invalid();
                if (part.getSize() > SocialText.MAX_BYTES) throw SocialFailure.large();
            }
        }
        // MockMvc file requests may expose files/parameters without servlet Parts.
        for (var entry : request.getMultiFileMap().entrySet())
            if (!entry.getKey().equals("image") || entry.getValue().size() != 1)
                throw SocialFailure.invalid();
        for (var entry : request.getParameterMap().entrySet())
            if (!fields.contains(entry.getKey()) || entry.getValue().length != 1)
                throw SocialFailure.invalid();
        var file = request.getFile("image");
        if (file == null) throw SocialFailure.invalid();
        return file;
    }
}
