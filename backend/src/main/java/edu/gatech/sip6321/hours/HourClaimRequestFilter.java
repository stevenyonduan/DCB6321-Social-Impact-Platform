package edu.gatech.sip6321.hours;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class HourClaimRequestFilter extends OncePerRequestFilter {
    private String path(HttpServletRequest r) {
        return r.getRequestURI().substring(r.getContextPath().length());
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest r) {
        return !path(r).matches(
                        "/api/users/me/hours|/api/organizations/me/hours|/api/organizations/me/hours/[^/]+/decision"
                                + "|/api/(?:users|organizations)/[^/]+/volunteer-hours");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest r, HttpServletResponse s, FilterChain chain)
            throws ServletException, IOException {
        s.setHeader("Cache-Control", "no-store");
        Set<String> methods =
                path(r).endsWith("/decision")
                        ? Set.of("PATCH", "OPTIONS")
                        : path(r).equals("/api/users/me/hours")
                                ? Set.of("GET", "HEAD", "POST", "OPTIONS")
                                : Set.of("GET", "HEAD", "OPTIONS");
        if (!methods.contains(r.getMethod())) {
            s.setStatus(405);
            s.setHeader("Allow", String.join(", ", methods));
            s.setContentType("application/json");
            s.getWriter()
                    .write(
                            "{\"code\":\"METHOD_NOT_ALLOWED\",\"message\":\"Use a supported hours method.\"}");
            return;
        }
        chain.doFilter(r, s);
    }
}
