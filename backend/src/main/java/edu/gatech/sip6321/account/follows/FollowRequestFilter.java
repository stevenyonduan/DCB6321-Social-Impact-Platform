package edu.gatech.sip6321.account.follows;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import java.io.IOException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.ServletRequestPathUtils;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;

/** Reject bodies without buffering them and preserve private error responses before MVC. */
@Component
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class FollowRequestFilter extends OncePerRequestFilter {
    private static final PathPattern USER =
            PathPatternParser.defaultInstance.parse("/api/users/{id}/follow");
    private static final PathPattern ORGANIZATION =
            PathPatternParser.defaultInstance.parse("/api/organizations/{id}/follow");

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        var path = ServletRequestPathUtils.parseAndCache(request).pathWithinApplication();
        return !(USER.matches(path) || ORGANIZATION.matches(path));
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader("Cache-Control", "no-store");
        switch (request.getMethod()) {
            case "OPTIONS" -> {
                chain.doFilter(request, response);
                return;
            }
            case "GET", "HEAD", "PUT", "DELETE" -> {}
            default -> {
                response.setHeader("Allow", "GET, HEAD, PUT, DELETE, OPTIONS");
                error(response, 405, "METHOD_NOT_ALLOWED", "Use GET, PUT or DELETE.");
                return;
            }
        }
        if ((request.getQueryString() != null && !request.getQueryString().isEmpty())
                || request.getContentLengthLong() > 0
                || request.getInputStream().read() != -1) {
            var failure = FollowFailure.invalid();
            error(response, 400, failure.code(), failure.getMessage());
            return;
        }
        chain.doFilter(request, response);
    }

    private void error(HttpServletResponse response, int status, String code, String message)
            throws IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        response.getWriter().write("{\"code\":\"" + code + "\",\"message\":\"" + message + "\"}");
    }
}
