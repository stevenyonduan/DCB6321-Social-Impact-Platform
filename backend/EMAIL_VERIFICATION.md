# Email verification — SCRUM-31

## Current lifecycle and API

This contract supersedes the earlier automatic-confirmation signup and read-only login contracts.
Supabase owns passwords, OTP generation/delivery, confirmation state and sessions. No new migration,
Auth admin credentials, application token store or cleanup job is introduced.

1. POST /api/auth/signup keeps the strict email/password/firstName/lastName request. It forwards
   names as untrusted profile metadata. A valid user-only Auth response returns **202**
   `{"status":"VERIFICATION_REQUIRED"}`. Obfuscated duplicates and recognized duplicate errors
   produce the same response. No application profile, identity or session is returned or persisted.
   Unexpected immediate-session responses fail closed with AUTH_RESPONSE_INVALID (502).
2. POST /api/auth/complete-signup and POST /api/auth/verify-email accept only
   `{"email":"student@example.test","code":"123456"}`.
   The backend calls Auth POST /verify with fixed **signup** type, email and token. It validates the
   complete session and checks its UUID/email against authenticated GET /user and a nonanonymous,
   confirmed email identity. The inline signup flow uses `/api/auth/complete-signup`. It returns
   the login user/session response after confirming eligibility and finding or provisioning a
   matching profile. If confirmation succeeds but session setup cannot complete, it returns
   **200** `{"status":"EMAIL_VERIFIED"}` so users can continue with password login. The standalone
   `/api/auth/verify-email` route always returns this confirmation-only response. For either
   confirmation-only response, the backend discards the issued session and attempts a local logout
   to revoke it without affecting other sessions.
3. POST /api/auth/resend-verification accepts only `{"email":"student@example.test"}` and calls
   Auth POST /resend with fixed **signup** type. Success is **202**
   `{"status":"VERIFICATION_REQUEST_ACCEPTED"}`. Known nonexistent/confirmed account errors are
   obscured. This never creates an account, initiates passwordless login or resets original age.
4. Subsequent sign-ins use the existing password. POST /api/auth/login retains the existing 200
   user/session response, strict complete-session validation and authenticated GET /user lookup.
   Only after a matching existing profile or committed eligible provisioning can it release a session.
   React adopts it through the existing singleton client, then validates /api/users/me before access.

All auth responses, including errors, use Cache-Control: no-store. Auth requests are limited to
16 KiB before MVC parsing; unknown fields and scalar coercion are rejected. No request body or
provider response is logged. DTO string representations redact credentials. Finite timeouts,
64 KiB upstream response limits, HTTPS origins and redirect rejection remain in force.

Incorrect/expired/used OTP errors map to 400 VERIFICATION_INVALID with a fixed message. Provider
429 responses remain AUTH_RATE_LIMITED; 5xx/network errors map to AUTH_UNAVAILABLE (503), malformed
responses to AUTH_RESPONSE_INVALID (502). Login retains generic INVALID_CREDENTIALS for
email_not_confirmed, wrong password and banned accounts to avoid account enumeration. The login
page offers verification to everyone. Accepted signup/resend responses never guarantee delivery.

## Deferred provisioning and compatibility

Set **SIP_EMAIL_VERIFICATION_ROLLOUT_AT** to the explicitly approved UTC ISO-8601 instant ending
in Z. There is no inferred timestamp. An absent/blank value disables missing-profile provisioning
while existing profiles can still log in; a malformed nonblank value prevents Auth configuration
startup. Never choose a cutoff from a sample or silently use application startup time.

A missing profile is provisioned only after successful password authentication or an accepted
signup OTP submitted through `/api/auth/complete-signup`, validated session,
authoritative email confirmation, nonanonymous identity, original Auth created_at at/after the
cutoff and not in the future, exclusively email provider identities and provider-managed
app_metadata provider/providers. first_name/last_name are untrusted: they must be nonblank, valid
Unicode without NUL and at most 100 code points. They never authorize roles or organizations.
Eligible direct public Supabase email/password registrations are intentionally supported as STANDARD;
there is no assertion that registration passed through Spring.

UserService.createStandardAccount remains the sole persistence path. Auth calls are outside JDBC
transactions. Bounded retries re-read the trusted UUID after transient/uncertain outcomes; duplicate
inserts recover only a matching canonical UUID/email, preserving persisted data and privileges.
The database's unique constraints protect concurrent first logins. Failure returns no session and
never deletes or unconfirms Auth identities; eligible users can retry password login later.
Historical Auth-only users, invalid metadata, unsupported providers or identity conflicts require
operator reconciliation; never merge by email or ask a confirmed user to repeat signup.

Existing profiles are reused without overwriting names, biography, avatar, global roles or
organization OWNER/ADMIN permissions. Historical automatic confirmation is not proof of mailbox
ownership. Existing users with missing/malformed confirmation state fail closed: an authorized
operator must investigate identity/configuration history; do not auto-confirm or alter timestamps.

## Server-side authorization audit

Authenticated GET /user must return a nonanonymous identity and a parseable, nonfuture
email_confirmed_at. A decoded JWT or editable user_metadata is never proof of confirmation.
ProfileService.me additionally requires a persisted application profile. OrganizationAuthorization
uses that path and current database permissions. Social posts/edits/likes/saves/comments, feed,
interests, follows, opportunity discovery/publication, event registration and organization
management all use those shared checks. Profile patch and avatar writes verify the token then
require the existing/locked account. Private image reads/uploads likewise require an application
account before Storage access. No new security framework or organization permissions are added.

Repository migrations V001–V011 retain RLS and browser-role revocations; they are unchanged.
Private Storage credentials remain server-side in their existing scope. The operator must verify
actual Data API grants and private bucket policies at rollout: no browser read/write policy may
bypass backend checks. Live policies have not been inspected or changed by this ticket.

## Mandatory manual Supabase prerequisites

No live settings or SQL are changed by implementation. Review and record these values in the
team's private rollout record before allowing registrations:

| Setting | Required review |
| --- | --- |
| Auth providers | Email/password and signup enabled; Confirm email **ON**; unsupported providers and anonymous Auth disabled |
| Confirmation template | Only Confirm signup uses `{{ .Token }}`, with instructions to enter it at the application's /verify-email page; no credential-bearing URL |
| Sender | Approved SOW sender name, address and verified SMTP domain; record actual values during review |
| SMTP | Configure and test custom SMTP for arbitrary recipients; default delivery is restricted to team addresses and currently limited to 2 messages/hour |
| OTP format | Docs describe six numeric digits; Auth supports configurable lengths. App accepts 6–10 ASCII digits, preserving leading zeros. Verify actual project length is within that range |
| OTP expiry | Record and test the actual configured duration; never assume delivery or validity from the UI |
| Email/verification limits | Review project send quotas, per-recipient interval and verify limits; provider returns 429 |
| Resend | UI cooldown is 60 seconds after signup/resend or a 429. Coordinate provider interval with this value; provider limits are the security boundary |
| Rollout | Approved UTC cutoff, same Supabase project in frontend/backend, isolated validation and existing account compatibility review |

The backend proxy shares its upstream IP's provider limits across callers; no browser-supplied
forwarded IP is trusted. UI cooldown is temporary and can reset across navigation/reload; no
automatic resend loop exists. Passwords/OTPs never enter storage, URLs or analytics.

**Approved Approach 1 limitation:** Correct provider configuration is mandatory. A confirmation
timestamp cannot distinguish automatic confirmation from mailbox verification. Rejecting an
unexpected session at signup cannot stop that accidentally auto-confirmed identity from later
meeting login eligibility. A current settings check would not prove historical settings either.
The developer explicitly accepted this operational prerequisite and the no-new-schema design.
Do not claim robustness against arbitrary configuration mistakes. If stronger evidence is later
required, separately review a trusted verification registry and its failure/recovery semantics.

## Coordinated rollout and rollback (separate approval required)

1. Review code and configuration; complete isolated Auth/email testing and legacy OWNER/ADMIN tests.
2. Restrict new registrations during transition. Do not enable confirmation while old signup serves
   traffic, or new signup while automatic confirmation is enabled.
3. Review actual frontend/backend project alignment, sender/SMTP, template, expiry and rate limits.
4. Enable approved confirmation settings, record the approved UTC rollout cutoff and configure it.
5. Deploy reviewed compatible backend/frontend, test authorized synthetic accounts, then reopen signup.
6. Monitor sanitized verification/provisioning failures. Keep signup unavailable if delivery or
   configuration is unresolved. No deploy or infrastructure change is authorized by this document.

On failure, restrict registration while preserving Confirm email. Do not blindly restore old signup,
confirm/delete pending users, change confirmation timestamps/passwords, modify application profiles,
or revoke unrelated sessions. Provider rollback requires separate review.

## Isolated verification and SCRUM-30 handoff

Default builds use mocked Auth HTTP and do not contact Supabase. PostgreSQL tests use disposable
Testcontainers. Real Auth, OTP reuse/expiry, mail delivery and provider resend age behavior need
separate isolated validation; mocks cannot establish those properties.

For an isolated local stack, first inspect the installed Supabase CLI version and --help. Use its
supported config format, enable email confirmations, and capture emails in Mailpit. Current docs
reference http://127.0.0.1:54324. Production HTTPS validation stays strict: use a test-only adapter
configuration or local TLS; never weaken deployed checks. Alternatively use a separately authorized
disposable development project with synthetic users, never production accounts.

Exercise: pending signup → no public.users row/session → denied login/protected actions → wrong OTP
rejected → correct OTP → confirmed Auth and exactly one STANDARD profile → signed-in Home →
logout/password login without duplicate. Separately test standalone verification and confirmation-only
fallback followed by password login. Also test
resend, duplicate registration, expired/used OTPs, provisioning outage/retry, legacy OWNER/ADMIN,
session refresh and restoration. Record actual configuration and results before deployment.

SCRUM-30 must identify supported, nonanonymous email/password identities at/after the approved
cutoff using provider-managed original created_at and confirmation state, not editable metadata.
Pending identities have no public.users profile; resend does not change original account age.
Confirmed identities must survive provisioning outages. Legacy application accounts are protected.
NULL email_confirmed_at alone does not establish deletion eligibility. Deletion scope, dependent
records, concurrency, transaction safety and scheduling require separate approval and testing.

SCRUM-30 now supplies [private unverified-account cleanup](UNVERIFIED_ACCOUNT_CLEANUP.md), with
an additive migration, shared eligibility/preflight, bounded transactional deletion and local SQL
tests. Hosted migration and Cron activation remain separate operator actions. It uses the identical
approved rollout cutoff, preserves confirmed Auth-only accounts and never resets age on resend.

## References verified during implementation

- [Auth REST contract](https://github.com/supabase/auth/blob/master/openapi.yaml): POST /verify and /resend support signup type; local logout scope.
- [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates): Token and Confirm email requirements.
- [Password Auth](https://supabase.com/docs/guides/auth/passwords), [OTP verification](https://supabase.com/docs/reference/javascript/auth-verifyotp), [resend](https://supabase.com/docs/reference/javascript/auth-resend).
- [Rate limits](https://supabase.com/docs/guides/auth/rate-limits), [SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [isolated Auth testing](https://supabase.com/docs/guides/auth/testing-auth-flows).

The referenced development decision register is absent in this checkout. Historical documentation
still describes earlier authorization scopes; this approved SCRUM-31 contract supersedes those
signup/login/email-verification portions, without approving unrelated proposals.
