package edu.gatech.sip6321.auth;

/** Pending signup never accesses the application database. */
public class SignupService {
    private final SupabaseAuthClient auth;

    public SignupService(SupabaseAuthClient auth) {
        this.auth = auth;
    }

    public SignupPendingResponse signup(SignupRequest request) {
        return auth.signup(request);
    }
}
