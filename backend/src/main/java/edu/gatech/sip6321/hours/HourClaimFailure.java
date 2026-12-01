package edu.gatech.sip6321.hours;

public final class HourClaimFailure extends RuntimeException {
    private final int status;
    private final String code;

    private HourClaimFailure(int status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public int status() {
        return status;
    }

    public String code() {
        return code;
    }

    static HourClaimFailure invalid() {
        return of(400, "INVALID_REQUEST", "Check request fields, IDs and pagination parameters.");
    }

    static HourClaimFailure hours() {
        return of(
                400,
                "INVALID_HOURS",
                "Hours must be between 0.01 and 24.00 with at most two decimal places.");
    }

    static HourClaimFailure date() {
        return of(
                400,
                "INVALID_WORK_DATE",
                "Work date must be a valid YYYY-MM-DD date today or earlier in UTC.");
    }

    static HourClaimFailure description() {
        return of(
                400,
                "INVALID_DESCRIPTION",
                "Provide nonblank plain text evidence of at most 2000 Unicode code points without disallowed controls.");
    }

    static HourClaimFailure event() {
        return of(
                400,
                "INVALID_EVENT",
                "The event must belong to the organization, have ended, and cover the work date in UTC.");
    }

    static HourClaimFailure decision() {
        return of(400, "INVALID_DECISION", "Decision status must be APPROVED or DENIED.");
    }

    static HourClaimFailure missing() {
        return of(404, "HOUR_CLAIM_NOT_FOUND", "Hour claim not found.");
    }

    static HourClaimFailure conflict() {
        return of(409, "HOUR_CLAIM_ALREADY_DECIDED", "This hour claim has already been decided.");
    }

    static HourClaimFailure self() {
        return of(403, "SELF_REVIEW_FORBIDDEN", "You cannot review your own hour claim.");
    }

    static HourClaimFailure unavailable() {
        return of(503, "HOURS_UNAVAILABLE", "Hour claim access is temporarily unavailable.");
    }

    static HourClaimFailure of(int status, String code, String message) {
        return new HourClaimFailure(status, code, message);
    }
}
