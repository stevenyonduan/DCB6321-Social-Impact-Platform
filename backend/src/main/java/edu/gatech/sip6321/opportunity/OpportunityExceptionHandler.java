package edu.gatech.sip6321.opportunity;

import edu.gatech.sip6321.account.interests.UnknownInterestException;
import edu.gatech.sip6321.auth.ProfileFailure;
import edu.gatech.sip6321.auth.SignupExceptionHandler;
import edu.gatech.sip6321.organization.OrganizationFailure;
import edu.gatech.sip6321.social.SocialFailure;
import org.springframework.dao.DataAccessException;
import org.springframework.http.*;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.TransactionException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.*;

@RestControllerAdvice(
        assignableTypes = {OpportunityController.class, OpportunityDiscoveryController.class})
public class OpportunityExceptionHandler {
    @ExceptionHandler(UnknownInterestException.class)
    ResponseEntity<SignupExceptionHandler.Error> unknownInterest() {
        return error(400, "UNKNOWN_INTEREST", "Choose interests from the current catalog.");
    }

    @ExceptionHandler(OpportunityFailure.class)
    ResponseEntity<SignupExceptionHandler.Error> failure(OpportunityFailure failure) {
        return error(failure.status(), failure.code(), failure.getMessage());
    }

    @ExceptionHandler(OrganizationFailure.class)
    ResponseEntity<SignupExceptionHandler.Error> organization(OrganizationFailure failure) {
        return error(failure.status(), failure.code(), failure.getMessage());
    }

    @ExceptionHandler(SocialFailure.class)
    ResponseEntity<SignupExceptionHandler.Error> image(SocialFailure failure) {
        if (failure.status() == 413) return tooLarge(failure);
        return error(failure.status(), failure.code(), failure.getMessage());
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    ResponseEntity<SignupExceptionHandler.Error> tooLarge(Exception ignored) {
        return error(413, "REQUEST_TOO_LARGE", "Opportunity photo upload exceeds the size limit.");
    }

    @ExceptionHandler(ProfileFailure.class)
    ResponseEntity<SignupExceptionHandler.Error> auth(ProfileFailure failure) {
        return error(failure.status(), failure.code(), failure.getMessage());
    }

    @ExceptionHandler({
        HttpMessageNotReadableException.class,
        MethodArgumentTypeMismatchException.class,
        MultipartException.class,
        org.springframework.web.multipart.support.MissingServletRequestPartException.class
    })
    ResponseEntity<SignupExceptionHandler.Error> invalid(Exception exception) {
        // Jackson wraps DTO validation; preserve only our fixed public messages, never parser text.
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof OpportunityFailure failure) return failure(failure);
        }
        return failure(OpportunityFailure.invalid());
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    ResponseEntity<SignupExceptionHandler.Error> mediaType(Exception ignored) {
        return error(415, "UNSUPPORTED_MEDIA_TYPE", "Use application/json or multipart/form-data.");
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    ResponseEntity<SignupExceptionHandler.Error> method(Exception ignored) {
        return error(405, "METHOD_NOT_ALLOWED", "Use a supported opportunity method.");
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<SignupExceptionHandler.Error> database(Exception ignored) {
        return error(
                503, "OPPORTUNITY_UNAVAILABLE", "Opportunity access is temporarily unavailable.");
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<SignupExceptionHandler.Error> unexpected(Exception ignored) {
        return error(500, "INTERNAL_ERROR", "Opportunity access could not be completed.");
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
