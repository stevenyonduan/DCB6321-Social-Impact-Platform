# SCRUM-31 implementation report

Implemented locally on feature/SCRUM-31-email-verification. Local verification is complete;
**deployment readiness is not established**. No commit, push, PR creation, deployment, live SQL,
Supabase settings change, account deletion or SCRUM-30 implementation was performed.

## Changes and lifecycle

Signup now returns pending verification without an application profile or session. The backend
uses Supabase signup OTP verification/resend with a fixed signup type, validates confirmation
through authenticated user lookup, discards the verification session and attempts local-only
revocation. Verification is followed by ordinary password login, not automatic application login.

Only a successful validated password login can provision a missing profile, and only when an
explicit approved UTC rollout cutoff, original Auth creation time, nonanonymous confirmed email
identity, exclusively email provider state and valid untrusted profile names qualify it.
UserService remains the sole STANDARD-account writer. Its transactions commit before session
release. The extracted retry/reconciliation logic preserves concurrent and uncertain-commit
outcomes; later login can retry without deleting Auth or repeating signup/confirmation.

The UI retains existing styling and session infrastructure, clears signup passwords, presents a
single OTP input, safe errors/loading states and a 60-second resend cooldown. /verify-email works
without retained signup state. Verification never calls setSession; password login keeps the
existing profile identity check, restoration/refresh/logout and protected routing. Safe return
navigation is preserved through verification and login. Stale signup requests cannot change UI
after navigation; verification requests abort on unmount. No password or code persistence is added.

## API contracts

Every auth response has Cache-Control: no-store. Existing request allowlists/validation remain;
new verification/resend requests reject unknown fields and share the 16 KiB auth body limit.

| Endpoint | Request | Successful response |
| --- | --- | --- |
| POST /api/auth/signup | Existing email/password/firstName/lastName | 202 `{"status":"VERIFICATION_REQUIRED"}` |
| POST /api/auth/verify-email | `{"email":"student@example.test","code":"123456"}` | 200 `{"status":"EMAIL_VERIFIED"}` |
| POST /api/auth/resend-verification | `{"email":"student@example.test"}` | 202 `{"status":"VERIFICATION_REQUEST_ACCEPTED"}` |
| POST /api/auth/login | Existing email/password | Existing 200 user/session DTO, after profile reuse or committed provisioning |

Recognized duplicate signup errors and obfuscated successes share the pending response. No
identity, profile or session appears in signup/verification/resend results. Invalid/expired/used
code errors use 400 VERIFICATION_INVALID; rate limits remain 429 AUTH_RATE_LIMITED; provider
outages remain 503 and malformed upstream responses 502. Resend rejects unexpected session
response bodies. No response promises delivery or discloses account state. Login intentionally
retains generic INVALID_CREDENTIALS for email_not_confirmed; the UI offers verification to all.

## Enforcement and existing accounts

Shared authenticated Supabase GET /user validation now rejects missing, malformed or future
confirmation timestamps and missing/true anonymous state. JWT decoding/editable metadata cannot
establish confirmation or permissions. Protected routes also require a persisted application
account through existing profile/organization helpers. The audit covered profile reads/updates,
social reads/mutations/images, interests, follows, opportunities/registrations and organization
management; avatar writes retain token validation plus locked-account requirements.

Existing matching profiles preserve names, bio, avatars, roles, organization associations and
OWNER/ADMIN authority. UUID/email conflicts fail closed, without email-only linking or overwrites.
Historical automatically confirmed accounts are not represented as mailbox-verified. An existing
account with missing confirmation requires operator investigation, not automatic timestamp edits.
Repository RLS/browser-role revocations and private Storage architecture remain unchanged; live
policies and bucket configuration have not been inspected or changed.

## Validation performed

Environment: JDK 21.0.2, Node 24.22.3, local Docker Desktop. The system Node is 22, so frontend
commands were run through npm exec --package=node@24 to use the required major version. Maven
used the installed JDK 21 via JAVA_HOME. Homebrew Git was used because the macOS Git shim lacks
Command Line Tools; the dedicated branch and initially clean working tree were verified.

| Command | Final result |
| --- | --- |
| Backend targeted auth tests | Passed; followed by broader complete verification |
| Backend ./mvnw spotless:apply | Passed; only affected Java files changed formatting |
| Backend ./mvnw verify | Passed: **727 tests**, zero failures/errors/skips, formatting and executable packaging |
| Backend ./mvnw -Ppostgres-it verify | Passed: same **727 tests + 121 PostgreSQL integration tests**, zero failures/errors/skips |
| Frontend npm ci | Passed; lockfile/dependencies unchanged |
| Frontend npm run typecheck | Passed |
| Frontend npm run lint | Passed |
| Frontend npm run format:check | Passed |
| Frontend npm test | Passed: **176 tests in 10 files** |
| Frontend npm run build | Passed |
| git diff --check / git diff --cached --check | Passed; changed/new files reviewed separately |
| Editor diagnostics | No errors in affected backend Auth and frontend source |

Backend coverage includes pending/duplicate signup, immediate-session rejection, strict requests,
OTP errors, confirmed identity checks, session suppression/local revocation, resend privacy and
malformed responses, rollout eligibility, invalid metadata, provider restrictions, preservation of
existing roles/profile data, retry/duplicate/uncertain-commit recovery and representative shared
social/organization authorization denial. Real PostgreSQL tests include concurrent first logins,
new transactional retries, retained Auth identity and subsequent login retry. Frontend coverage
includes pending signup without session adoption, cleared password, standalone verification,
resend/cooldown/errors/loading, cancellation, safe return routing, generic rejected-login access
to verification, normal login/logout, restore/refresh and private route regression behavior.

Earlier development runs found compile errors, obsolete immediate-signup assertions and a Mockito
restubbing error; those were corrected before the successful final runs. One intermediate full
backend run also caught a formatting change made during verification; final formatting/checks pass.
The final frontend suite also passed the preexisting organization 401 test that failed in one
earlier focused run; no unrelated organization implementation/test was changed.

## Untested deployment requirements and accepted limits

- No full isolated Supabase Auth stack or SMTP delivery test was run: the Supabase CLI is absent.
  Mocked HTTP does not establish actual mail delivery, provider OTP expiry/reuse, resend age
  behavior or deployed configuration. Run the [isolated test checklist](EMAIL_VERIFICATION.md#isolated-verification-and-scrum-30-handoff) before deployment.
- Supabase Confirm email ON, enabled email/password registration, reviewed Confirm signup Token
  template, approved sender/custom SMTP, configured OTP length/expiry/send/verification limits,
  matching frontend/backend project and an explicitly approved SIP_EMAIL_VERIFICATION_ROLLOUT_AT
  are mandatory. Actual project settings were not read or changed. The UI accepts 6–10 ASCII
  digits; confirm the project's OTP length is supported and coordinate the 60-second cooldown.
- **Approved Approach 1:** Correct confirmation configuration is an operational prerequisite.
  Rejecting an immediate signup session does not undo automatic confirmation. A later login can
  provision that identity if settings were wrong. No-new-schema timestamp checks cannot prove
  mailbox ownership under arbitrary provider misconfiguration. This limit was explicitly accepted.
- Missing cutoff disables deferred provisioning; malformed nonblank cutoff prevents Auth startup.
  Historical Auth-only/unsupported identities and invalid metadata still need operator assistance.
- Verification-only session revocation is best effort and cannot invalidate already-issued access
  tokens immediately. No verification session credentials reach the frontend or application DB.
- npm ci reported **nine moderate dependency advisories** in the existing locked dependency set.
  This ticket did not change dependencies or apply unrelated security/package upgrades.
- Existing links to docs/development-decisions.md and docs/readiness-report.md are broken because
  those files are absent. The missing decision register and historical documentation discrepancies
  are documented; no new architecture decisions were inferred from those missing records.

## Rollout, rollback and SCRUM-30 handoff

The [configuration/runbook](EMAIL_VERIFICATION.md#coordinated-rollout-and-rollback-separate-approval-required)
requires a separately approved coordinated transition: restrict registration, validate isolated Auth
and existing accounts, configure confirmation/template/SMTP, establish the reviewed UTC cutoff,
deploy compatible applications, validate authorized synthetic accounts, then reopen registration.
If anything material fails, keep registrations restricted while preserving confirmation. Do not
blindly restore old signup, auto-confirm/delete accounts, reset passwords/timestamps or revoke
unrelated sessions. Provider rollback requires separate review.

SCRUM-30 must use original Auth created_at, provider confirmation state, supported nonanonymous
email/password population and the approved cutoff; NULL confirmation alone is insufficient.
Pending accounts have no application profile; confirmed accounts survive provisioning failures;
legacy accounts/data remain protected. Resend does not issue an account-creation operation.
Deletion safety, dependent records, concurrency and scheduling remain separate work.

## Suggested PR

Title: **SCRUM-31: Implement email verification and deferred account provisioning**

Description:

New volunteer signup previously returned an authenticated session and provisioned a profile
immediately. Signup now returns pending email verification, with signup-only OTP verification and
resend endpoints and a standalone verification screen. Password login provisions eligible confirmed
STANDARD profiles once, while shared Auth checks require confirmation and existing accounts keep
their data and organization permissions.

No migration or dependency change. Correct Supabase confirmation/SMTP settings and an explicit UTC
rollout cutoff are prerequisites; the approved no-new-schema configuration limitation and coordinated
rollout/rollback are documented. Validation: 727 backend tests, 121 disposable PostgreSQL integration
tests, 176 frontend tests, required formatting/lint/typecheck/build checks. Real Supabase email/OTP
integration remains untested and must be completed before deployment.

## File inventory

Created (11):

- [backend/EMAIL_VERIFICATION.md](EMAIL_VERIFICATION.md)
- [backend/SCRUM31_IMPLEMENTATION_REPORT.md](SCRUM31_IMPLEMENTATION_REPORT.md)
- [backend/src/main/java/edu/gatech/sip6321/auth/AccountProvisioning.java](src/main/java/edu/gatech/sip6321/auth/AccountProvisioning.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/EmailVerificationRequest.java](src/main/java/edu/gatech/sip6321/auth/EmailVerificationRequest.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/ResendVerificationRequest.java](src/main/java/edu/gatech/sip6321/auth/ResendVerificationRequest.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/SignupPendingResponse.java](src/main/java/edu/gatech/sip6321/auth/SignupPendingResponse.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/VerificationService.java](src/main/java/edu/gatech/sip6321/auth/VerificationService.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/AccountProvisioningTest.java](src/test/java/edu/gatech/sip6321/auth/AccountProvisioningTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/VerificationControllerTest.java](src/test/java/edu/gatech/sip6321/auth/VerificationControllerTest.java)
- [frontend/src/components/EmailVerificationForm.test.tsx](../frontend/src/components/EmailVerificationForm.test.tsx)
- [frontend/src/components/EmailVerificationForm.tsx](../frontend/src/components/EmailVerificationForm.tsx)

Modified (34):

- [README.md](../README.md)
- [backend/.env.example](.env.example)
- [backend/ACCOUNTS.md](ACCOUNTS.md)
- [backend/LOGIN.md](LOGIN.md)
- [backend/PROFILE.md](PROFILE.md)
- [backend/SIGNUP.md](SIGNUP.md)
- [backend/src/main/java/edu/gatech/sip6321/auth/AuthenticationController.java](src/main/java/edu/gatech/sip6321/auth/AuthenticationController.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/HttpSupabaseAuthClient.java](src/main/java/edu/gatech/sip6321/auth/HttpSupabaseAuthClient.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/LoginService.java](src/main/java/edu/gatech/sip6321/auth/LoginService.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/SignupConfiguration.java](src/main/java/edu/gatech/sip6321/auth/SignupConfiguration.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/SignupRequestFilter.java](src/main/java/edu/gatech/sip6321/auth/SignupRequestFilter.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/SignupService.java](src/main/java/edu/gatech/sip6321/auth/SignupService.java)
- [backend/src/main/java/edu/gatech/sip6321/auth/SupabaseAuthClient.java](src/main/java/edu/gatech/sip6321/auth/SupabaseAuthClient.java)
- [backend/src/test/java/edu/gatech/sip6321/account/UserPersistenceIT.java](src/test/java/edu/gatech/sip6321/account/UserPersistenceIT.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/AuthenticationControllerTest.java](src/test/java/edu/gatech/sip6321/auth/AuthenticationControllerTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/HttpSupabaseAuthClientTest.java](src/test/java/edu/gatech/sip6321/auth/HttpSupabaseAuthClientTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/LoginControllerTest.java](src/test/java/edu/gatech/sip6321/auth/LoginControllerTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/LoginServiceTest.java](src/test/java/edu/gatech/sip6321/auth/LoginServiceTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/SignupConfigurationTest.java](src/test/java/edu/gatech/sip6321/auth/SignupConfigurationTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/SignupDiagnosticsTest.java](src/test/java/edu/gatech/sip6321/auth/SignupDiagnosticsTest.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/SignupFixtures.java](src/test/java/edu/gatech/sip6321/auth/SignupFixtures.java)
- [backend/src/test/java/edu/gatech/sip6321/auth/SignupServiceTest.java](src/test/java/edu/gatech/sip6321/auth/SignupServiceTest.java)
- [docs/api.md](../docs/api.md)
- [docs/architecture.md](../docs/architecture.md)
- [docs/design/user-flows.md](../docs/design/user-flows.md)
- [docs/security.md](../docs/security.md)
- [frontend/DEMO.md](../frontend/DEMO.md)
- [frontend/src/App.test.tsx](../frontend/src/App.test.tsx)
- [frontend/src/App.tsx](../frontend/src/App.tsx)
- [frontend/src/api/auth.test.ts](../frontend/src/api/auth.test.ts)
- [frontend/src/api/auth.ts](../frontend/src/api/auth.ts)
- [frontend/src/auth/useAccount.ts](../frontend/src/auth/useAccount.ts)
- [frontend/src/navigation.ts](../frontend/src/navigation.ts)
- [frontend/src/pages/Account.tsx](../frontend/src/pages/Account.tsx)
