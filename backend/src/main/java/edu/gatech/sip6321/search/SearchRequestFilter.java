package edu.gatech.sip6321.search;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
public class SearchRequestFilter extends OncePerRequestFilter {
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !Set.of(
                        "/api/search/people",
                        "/api/search/organizations",
                        "/api/search/opportunities")
                .contains(request.getRequestURI().substring(request.getContextPath().length()));
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader("Cache-Control", "no-store");
        if (!Set.of("GET", "HEAD", "OPTIONS").contains(request.getMethod())) {
            response.setStatus(405);
            response.setHeader("Allow", "GET, HEAD, OPTIONS");
            response.setContentType("application/json");
            response.getWriter()
                    .write(
                            "{\"code\":\"METHOD_NOT_ALLOWED\",\"message\":\"Use a supported search method.\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
