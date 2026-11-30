package edu.gatech.sip6321.search;

import edu.gatech.sip6321.auth.ProfileFailure;
import edu.gatech.sip6321.auth.SignupExceptionHandler;
import org.springframework.dao.DataAccessException;
import org.springframework.http.*;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice(assignableTypes = SearchController.class)
public class SearchExceptionHandler {
    @ExceptionHandler(SearchFailure.class)
    ResponseEntity<SignupExceptionHandler.Error> invalid(SearchFailure failure) {
        return error(400, "INVALID_REQUEST", failure.getMessage());
    }

    @ExceptionHandler(ProfileFailure.class)
    ResponseEntity<SignupExceptionHandler.Error> auth(ProfileFailure failure) {
        return error(failure.status(), failure.code(), failure.getMessage());
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<SignupExceptionHandler.Error> database(Exception ignored) {
        return error(503, "SEARCH_UNAVAILABLE", "Search is temporarily unavailable.");
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<SignupExceptionHandler.Error> unexpected(Exception ignored) {
        return error(500, "INTERNAL_ERROR", "Search could not be completed.");
    }

    private ResponseEntity<SignupExceptionHandler.Error> error(
            int status, String code, String message) {
        var response =
                ResponseEntity.status(status)
                        .cacheControl(CacheControl.noStore())
                        .contentType(MediaType.APPLICATION_JSON);
        if (status == 401) response.header(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
        return response.body(new SignupExceptionHandler.Error(code, message));
    }
}
