# Authenticated user profile

> **Current SCRUM-31 contract:** [Email verification and deferred provisioning](EMAIL_VERIFICATION.md)
> supersedes earlier automatic-confirmation signup, immediate signup sessions and read-only login
> descriptions below. Signup returns 202 VERIFICATION_REQUIRED with no profile/session; verification
> and resend use dedicated endpoints. Confirmed eligible users provision on password login.
> Protected requests require authoritative confirmation plus an application profile.
> Existing permissions remain intact. Earlier implementation and verification records are historical.


`GET /api/users/me` accepts `Authorization: Bearer <supabase_access_token>` and no body.
It is enabled by the existing `SIP_AUTH_ENABLED=true` setting and database-capable profile,
alongside signup/login. The current organization-role contract requires reviewed V004 first;
no new Render variable, dependency, or CORS change is required. SCRUM-45 adds the backend
profile update contract below; the frontend editor remains separate work (SCRUM-44).

HTTP 200 returns a plain application profile object with `Cache-Control: no-store`:

```json
{
  "id": "b6034174-d377-4ad4-b96a-6777660143e6",
  "email": "student@example.com",
  "role": "STANDARD",
  "firstName": "Test",
  "lastName": "Student",
  "bio": null,
  "avatarUrl": null,
  "organizationId": null,
  "organizationRole": null,
  "createdAt": "2026-11-01T18:00:00Z"
}
```

All ten fields come from `public.users`. Nullable profile fields are present as JSON null;
`createdAt` is an ISO-8601 UTC instant. All existing account roles can read their own account.
No password, session, token, entity lifecycle state, or internal persistence field is returned.

The additive `organizationRole` is null, OWNER, or ADMIN, separate from the preserved global role.
See [organization management](ORGANIZATION_MANAGEMENT.md) for permissions and deployment order.

## Authentication and account lookup

The service requires exactly one Authorization header with the Bearer scheme (case insensitive),
one or more spaces, and a nonempty RFC 6750 credential. Combined/duplicate headers, controls,
extra credentials, and headers over 16,391 characters are rejected before contacting Auth.
The servlet container can reject oversized headers earlier according to its own limits.

The existing `HttpSupabaseAuthClient` verifies the token with `GET /auth/v1/user` against the
configured HTTPS Supabase origin, using the existing publishable key. It reuses the bounded
HTTP exchange, full-body timeout, response cap, and no-redirect policy used by signup/login.
There is no existing authentication filter; this endpoint makes exactly one verification request.
Supabase checks validity/expiry; the application never authorizes decoded JWT claims. The verified
UUID alone selects `UserService.getById` in its existing read-only transaction. Request IDs,
emails, roles, query parameters, or bodies cannot select another account. Application email drift
does not change the UUID lookup. GET never provisions, reconciles, edits, or deletes rows.

## Personal profile updates (SCRUM-45)

`PATCH /api/users/me` requires the same Bearer authentication and `Content-Type: application/json`.
All existing account types, including organization OWNER/ADMIN accounts, can update their own
personal profile. Supabase verifies the token once; only its verified UUID selects the account.
Client query parameters cannot select another account or grant permissions.

| Property | Accepted value | Omission |
| --- | --- | --- |
| `firstName` | Nonblank string, at most 100 Unicode code points | Preserve current first name |
| `lastName` | Nonblank string, at most 100 Unicode code points | Preserve current last name |
| `bio` | String or null; null clears the bio | Preserve current bio |

Names are not trimmed or truncated. Empty and whitespace-only names (including Unicode space
characters) and null names are invalid. Strings must be valid Unicode without NUL, consistent
with PostgreSQL text storage. Bio has no new database or per-field length constraint. The entire
JSON request is limited to **16,384 bytes**, including JSON syntax, UTF-8 bytes and escapes, matching
the signup/login request bound. Oversized bodies, including bodies without Content-Length,
receive HTTP 413 `REQUEST_TOO_LARGE`; non-JSON media types receive 415 `UNSUPPORTED_MEDIA_TYPE`.

Example request (omit unchanged properties):

```http
PATCH /api/users/me
Authorization: Bearer <development-access-token>
Content-Type: application/json

{"firstName":"Jordan","lastName":"Taylor","bio":"I enjoy volunteering at community gardens."}
```

HTTP 200 returns the same complete ten-field representation as GET, including null optional fields:

```json
{
  "id": "b6034174-d377-4ad4-b96a-6777660143e6",
  "email": "student@example.com",
  "role": "STANDARD",
  "firstName": "Jordan",
  "lastName": "Taylor",
  "bio": "I enjoy volunteering at community gardens.",
  "avatarUrl": null,
  "organizationId": null,
  "organizationRole": null,
  "createdAt": "2026-11-01T18:00:00Z"
}
```

`{"bio":null}` clears the bio; `{"firstName":"Jordan"}` leaves bio and last name unchanged.
`{}`, missing/null/non-object bodies, malformed JSON, wrong value types, invalid names and any
unknown property receive HTTP 400 `INVALID_REQUEST` with a fixed safe message.
Identity and permission properties are prohibited: `id`, `email`, `role`, `organizationId`,
`organizationRole`, `createdAt`, `avatarUrl`, passwords and other Auth/session fields.
For example, `{"firstName":"Jordan","role":"ADMIN","organizationId":"another-organization"}`
is rejected in full with HTTP 400; even the first name is not changed.

Updates use a Spring-managed write transaction and the existing pessimistic account-row lock.
Only supplied personal columns are dirtied, flushed and committed before success is returned.
Failures roll back the whole update. Identity, global/organization roles, association, avatar,
email and creation timestamp remain unchanged; no migrations or new permissions are required.
Missing accounts and Auth/database failures retain the error mappings below, including commit
failures. PATCH successes and errors have `Cache-Control: no-store`; 401 includes
`WWW-Authenticate: Bearer`. No tokens, SQL errors or raw exception messages are returned.

For SCRUM-44, send only changed approved fields using the current Supabase access token. Replace
the cached profile with the successful full response. Render names/bio as escaped text, never
trusted HTML. On a failure, retain the prior profile and handle the stable error code; refresh
expired sessions through the existing browser Auth lifecycle.

### Manual development test

Use the authorized development configuration described below with an existing test account.
In a private API client, obtain its token through the existing login flow and set the Bearer
header without logging or saving the credential. Read GET first, PATCH one name or bio, then GET
again to confirm persistence and unchanged protected fields. Test `{"bio":null}` and a partial
name update. Try `{}`, `{"firstName":null}` and `{"role":"ADMIN"}`: expect 400 and no changes.
Try a valid PATCH without a token: expect 401. Use only a development account you are authorized
to modify; these operations change that account. Restore its original personal values afterward.

## Errors

Errors use `{"code":"STABLE_CODE","message":"Safe message."}` and `Cache-Control: no-store`.
Authentication failures also include `WWW-Authenticate: Bearer`.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_REQUEST | PATCH body is empty, malformed, contains invalid values or prohibited/unknown properties |
| 413 | REQUEST_TOO_LARGE | PATCH JSON body exceeds 16,384 bytes |
| 415 | UNSUPPORTED_MEDIA_TYPE | PATCH requires application/json |
| 401 | UNAUTHORIZED | Missing/malformed Bearer header, rejected/expired token, or anonymous identity |
| 429 | AUTH_RATE_LIMITED | Existing provider rate-limit convention |
| 502 | AUTH_RESPONSE_INVALID | Malformed upstream identity/response or unexpected provider/configuration rejection |
| 503 | AUTH_UNAVAILABLE | Supabase 5xx, network failure, or timeout |
| 503 | ACCOUNT_PROVISIONING_REQUIRED | Verified identity has no application account; existing login convention |
| 503 | ACCOUNT_UNAVAILABLE | Database query/connection/transaction failure |
| 500 | INTERNAL_ERROR | Sanitized unexpected server error |

No upstream body, SQL, credentials, token, or exception message is included. Missing accounts use
login's existing provisioning convention rather than 404; follow the authorized recovery process
in [SIGNUP.md](SIGNUP.md#operator-assisted-reconciliation-runbook), outside these profile endpoints.
Verification depends on Supabase availability and makes a network request on each profile read/update.

## Local verification and manual test

From the repository root:

```sh
cd backend
./mvnw spotless:apply verify
./mvnw -Ppostgres-it verify
```

The second command requires Docker and uses disposable PostgreSQL only. Auth HTTP calls use a local
stub or mocks. No Supabase credentials are needed for automated tests.

For manual testing, use an explicitly authorized development project with an existing Auth identity
and matching application account. Configure private environment/IDE values as described in
[SIGNUP.md](SIGNUP.md): `SPRING_PROFILES_ACTIVE=database`, `SIP_AUTH_ENABLED=true`,
`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SIP_DB_URL`, `SIP_DB_USERNAME`, and `SIP_DB_PASSWORD`.
Spring does not load `.env` files automatically; schema initialization remains disabled.
Start with `./mvnw spring-boot:run` from `backend/`. In a separate private terminal at repository root:

```sh
SIP_TEST_BASE_URL=http://127.0.0.1:8080 python3 backend/scripts/profile-smoke.py
```

Enter the existing account's email/password when prompted. The password is hidden. The script
obtains `session.accessToken` from login and calls `/api/users/me`; it prints statuses and contract
checks only. Access/refresh tokens, profile data, and passwords are never printed or written to
a file or passed as command-line arguments. It refuses redirects and requires HTTPS except for
local loopback. Use a private terminal without HTTP tracing. Expect login/profile HTTP 200 and
`own_profile_and_contract_valid=True`, followed by two HTTP 401 checks with `passed=True`.
A nonzero exit indicates failure; raw error bodies are withheld.

## Render smoke test after separately approved deployment

No deployment or production request is performed by this ticket. Keep existing Render settings.
After deployment, run from the repository root with an authorized existing test account:

```sh
SIP_TEST_BASE_URL=https://YOUR-SERVICE.onrender.com python3 backend/scripts/profile-smoke.py
```

Expected results are the same as locally. Login is the only POST; subsequent requests are reads.
Do not create or modify production accounts to exercise missing-account, database, or upstream
failure cases; automated tests cover them in isolation. To check malformed authorization separately:

```sh
curl --silent --show-error --include \
  --header 'Authorization: Basic invalid' \
  https://YOUR-SERVICE.onrender.com/api/users/me
```

Expect HTTP 401, `Cache-Control: no-store`, and `UNAUTHORIZED`. No real token is used in this command.

## Change inventory

- Added `auth/ProfileController.java`, `ProfileService.java`, `ProfileResponse.java`,
  `ProfileFailure.java`, and `ProfileExceptionHandler.java` under `backend/src/main/java/edu/gatech/sip6321/`.
- Extended `auth/SupabaseAuthClient.java` and `HttpSupabaseAuthClient.java` with trusted access-token
  verification; registered the service in `SignupConfiguration.java`.
- Added `auth/ProfileControllerTest.java`; extended `auth/HttpSupabaseAuthClientTest.java`,
  `auth/SignupConfigurationTest.java`, and `account/UserPersistenceIT.java` under the matching test tree.
- Added `backend/scripts/profile-smoke.py` and this document; updated `README.md`, `backend/LOGIN.md`,
  `docs/api.md`, `docs/architecture.md`, and `docs/security.md`.

## Verification record

Verified locally on November 1, 2026 with JDK 21:

| Command (from backend/) | Ordinary tests | PostgreSQL tests | Result |
| --- | --- | --- | --- |
| `./mvnw spotless:apply verify` | 251 passed | Not requested | BUILD SUCCESS |
| `./mvnw -Ppostgres-it verify` | 251 passed | 18 passed | BUILD SUCCESS |

Both commands had zero failures, errors, or skips and passed formatting. Existing signup/login
tests passed. A local HTTP stub test sends login's returned access token through the profile
controller and verifies one Auth lookup per profile request. The PostgreSQL test compares all
account columns before/after reads and confirms missing accounts stay absent. Controller coverage
includes field mapping, spoofed identity parameters, malformed/duplicate/missing/oversized headers,
invalid credentials, safe error responses, database failures, and CORS preflight. Auth HTTP tests
cover rejected/expired tokens, malformed/anonymous identities, timeouts, and network/provider outages.

The smoke script passed syntax and a mocked login/profile/negative-request flow without exposing
credentials or making network calls. Tracked/staged diff whitespace checks, untracked-file
whitespace review, changed-file credential review, and new local documentation links passed.
Existing links to the absent `docs/development-decisions.md` and `docs/readiness-report.md` remain
unresolved. Initial sandboxed tests could not attach Mockito or bind loopback ports; verification
succeeded with test permissions enabled. No live Supabase or Render test was performed, production
data/settings were untouched, and nothing was committed, pushed, merged, or deployed.

## Member profile reads

`GET /api/users/{userId}` returns a dedicated member DTO to any signed-in application account,
including organization managers. The same route can read the caller's own member representation.
`GET /api/users/me`, PATCH and avatar ownership rules retain their existing behavior.
The server verifies the Supabase Bearer token through `ProfileService`, requires the requester's
persisted account, then looks up the target in `public.users`. No migration or browser DB grant is needed.

Example HTTP 200 (`Cache-Control: no-store`):

```json
{
  "id": "b6034174-d377-4ad4-b96a-6777660143e6",
  "firstName": "Jordan",
  "lastName": "Davis",
  "bio": "Community garden volunteer",
  "avatarUrl": null
}
```

These are the only member fields. Email, global and organization roles, organization association,
creation timestamp, saved posts, hours and authentication/session information are excluded.
The explicitly authorized member-read ticket resolves this bounded profile visibility policy;
broader D02 privacy/authorization decisions remain outside this change. The historically linked
`docs/development-decisions.md` is absent; its contents are not assumed.

Errors use the existing `{ "code": "...", "message": "..." }` envelope and no-store:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Target is not a canonical UUID (case insensitive) |
| 401 | UNAUTHORIZED | Missing, malformed, invalid or expired Bearer token; WWW-Authenticate: Bearer |
| 404 | MEMBER_NOT_FOUND | Target absent: "Member profile is unavailable." |
| 503 | ACCOUNT_PROVISIONING_REQUIRED | Verified requester has no application account |
| 503 | ACCOUNT_UNAVAILABLE | Database or transaction unavailable |

Existing 429 AUTH_RATE_LIMITED, 502 AUTH_RESPONSE_INVALID, 503 AUTH_UNAVAILABLE and generic
500 INTERNAL_ERROR mappings also apply. Authentication and requester verification precede target
lookup and target UUID validation. Internal exception details are never returned.

### Avatars and frontend compatibility

`avatarUrl` preserves the persisted reference, including null or a legacy external URL. Managed
photos are **private object references**, such as `profile-avatars/avatars/<userId>/<photoId>.png`,
not public URLs. Never construct a public Storage URL or place a reference directly in an image src.
Any authenticated, fully provisioned member can fetch another member's uploaded photo using
`GET /api/users/{userId}/avatar`. The existing `/api/users/me/avatar` GET remains the own-photo
shortcut; PUT/DELETE still modify only the caller's photo. The server uses the existing member
profile lookup to verify the requester and retrieve the target through UserService, validates the
persisted reference with `ProfileAvatarStorage.owns(targetId, reference)`, then downloads through
private Supabase Storage. Client-supplied query parameters cannot override the target or object path.

Success returns JPEG or PNG bytes with the matching `Content-Type`, `Cache-Control: no-store`, and
`X-Content-Type-Options: nosniff`. Error bodies use the existing safe JSON envelope and no-store:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Target ID is not a canonical UUID (case insensitive) |
| 401 | UNAUTHORIZED | Missing, malformed, invalid or expired Bearer token; WWW-Authenticate: Bearer |
| 404 | MEMBER_NOT_FOUND | Target account absent; "Member profile is unavailable." |
| 404 | AVATAR_NOT_FOUND | No managed avatar or reference outside the target's allowed namespace |
| 503 | ACCOUNT_PROVISIONING_REQUIRED | Verified requester has no persisted application account |
| 503 | ACCOUNT_UNAVAILABLE | Database or transaction unavailable |
| 503 | STORAGE_UNAVAILABLE | Storage disabled, unreachable, or upstream download fails validation |

Existing Auth-provider and generic internal-error mappings also apply. Storage-side errors,
including a stale reference whose object is no longer available, retain the existing 503 convention.
Null references, legacy external URLs, another member's namespace, other buckets, traversal paths,
and unsupported object names never reach the Storage download. The backend does not fetch external
URLs. It uses the configured private bucket and server-only credentials without returning either
credentials or signed/public Storage URLs. No bucket policy, RLS, database schema or upload/deletion
permission changes are required. This follow-up explicitly authorizes the bounded D02/D06 member
photo read capability previously deferred in PR #45.

For example, with A's current token and B's UUID in an authorized development API client:

```http
GET /api/users/b6034174-d377-4ad4-b96a-6777660143e6/avatar HTTP/1.1
Authorization: Bearer <A_ACCESS_TOKEN>
Accept: image/png, image/jpeg, application/json
```

A successful response is binary image data, not a JSON URL. The frontend should fetch this API
route with its current Bearer token and the member/author UUID, convert the successful response to
a Blob, and display an object URL. Revoke object URLs when replaced/unmounted or on sign-out, abort
obsolete requests and clear private images when the session changes. Do not put access tokens in
URLs, use an unauthenticated image src pointing at this route, or construct public Storage URLs.
Use the existing session refresh flow for 401 and fallback initials for unavailable photos/errors.
Legacy external URLs retain their current profile representation and existing frontend HTTP(S)
validation/no-referrer handling; this endpoint serves only managed uploaded photos.

Post and comment responses now add `author: { id, firstName, lastName, avatarUrl }`, using one
shared `AuthorSummary` DTO. Names/references come from current persisted users, never request fields.
See [social examples and query behavior](SOCIAL_POSTS.md#member-author-summaries).
The current frontend `src/api/posts.ts` validators tolerate added properties but its TypeScript
contracts and components must be extended to consume author names and references; this backend
change does not alter frontend rendering. Keep `authorId` for ownership checks.

### Manual test with two existing development members

Use an explicitly authorized development backend/database with existing V001–V006. Do not rerun
applied migrations. Start the backend using the existing [setup](../README.md) and server-only
configuration. Use two existing member accounts A and B, in separate browser sessions or API-client
environments; obtain each current access token through the existing login flow. Keep tokens private.

1. With A's Bearer token, GET `/api/users/me` to obtain A's UUID; repeat with B for B's UUID.
2. With A's token, GET `/api/users/<B_UUID>`, then `/api/users/<A_UUID>`. Expect 200 and exactly
   the five member fields above. Compare B's names/bio/avatar reference with B's own profile.
3. GET B's member URL without a token and with an invalid token (401). Use A's token with
   `not-a-uuid` (400) and an unused canonical UUID (404 MEMBER_NOT_FOUND). Check no-store headers.
4. With A's token, POST `/api/posts` with JSON `{ "textContent": "Member read test A" }`.
   With B's token, create a second post, then POST `/api/posts/<A_POST_UUID>/comments` with
   `{ "content": "Member read test B" }`. Confirm each returned author matches its authenticated member.
5. With A's token, GET `/api/posts?page=0&size=1`, follow subsequent pages, GET B's post detail,
   PUT `/api/posts/<B_POST_UUID>/like` and `/save`, then GET `/api/users/me/saved-posts`.
   Confirm B's author, counts and A's like/save flags. GET A's post comments; confirm B's author.
   With B's token, confirm A's saved post is absent from B's saved list.
6. With A's token, PATCH A's post text; confirm A's author remains correct. Attempt to PATCH B's
   post (403). With B's token, PATCH `/api/users/me` using a temporary bio and re-read B as A;
   confirm the updated bio and restore it. Existing GET/PATCH `/me` still returns the full own DTO.
7. If B has a managed avatar, use A's token to GET `/api/users/<B_UUID>/avatar`: expect matching
   image bytes, image/png or image/jpeg, no-store and nosniff. Confirm the profile value remains a
   private reference. As B, `/api/users/me/avatar` and `/api/users/<B_UUID>/avatar` return the same photo.
   Verify missing/invalid tokens (401), malformed IDs (400), missing members (404 MEMBER_NOT_FOUND)
   and a member without a managed photo (404 AVATAR_NOT_FOUND). Adding a `reference` query parameter
   must not change the image. Existing own-photo upload, replacement and removal remain available;
   use a disposable development photo/account if exercising these mutations.
8. Remove the test comment as B and the test posts as their owners. Restore any edited profile
   values. Do not delete accounts or modify unrelated data.

Requester provisioning failures and database outages are exercised automatically with mocks;
do not disrupt a running database or remove an existing member to simulate them manually.

### Initial profile and author verification — November 29, 2026

Executed with Java 21.0.5:

| Command (from backend) | Result |
| --- | --- |
| `./mvnw spotless:apply verify` | BUILD SUCCESS; 594 ordinary tests, zero failures/errors/skips |
| `./mvnw -Ppostgres-it verify` | BUILD SUCCESS; 594 ordinary tests and 88 PostgreSQL integration tests, zero failures/errors/skips |

The 13 social PostgreSQL tests include mixed persisted authors, all response paths, profile edits,
privacy, pagination/ordering, interactions and constant SQL statement counts (2 for feed/saved pages,
3 for comment pages including requester verification). Existing own-profile GET/PATCH and private
avatar regressions passed. The database tests used disposable PostgreSQL 17 containers, real
migrations and mocked Supabase Auth/Storage; no live Supabase data or deployment was accessed.

Initial attempts encountered sandbox JVM-attachment restrictions, a corrected Mockito restubbing
error in a new test, and a stopped Docker daemon. The final successful runs above used Java 21
outside the sandbox with Docker Desktop running. Frontend checks were not run because no frontend
files changed. Tracked/staged whitespace checks and new-source review passed; changed files were
reviewed for credential patterns. New documentation links resolve; the pre-existing missing
`docs/development-decisions.md` reference remains a repository limitation.

### Member-avatar follow-up verification — November 29, 2026

Implemented on `feature/member-avatar-reads` from main after PR #45 was merged.
Executed with Java 21.0.5:

| Check (from backend) | Actual result |
| --- | --- |
| Focused avatar/profile and private Storage HTTP tests | 101 passed; zero failures/errors/skips |
| `./mvnw verify` | BUILD SUCCESS; 613 ordinary tests; zero failures/errors/skips |
| `./mvnw -Ppostgres-it verify` | BUILD SUCCESS; 613 ordinary and 89 PostgreSQL tests; zero failures/errors/skips |

The new unit tests exercise the real Storage namespace validator against absent, legacy external,
wrong-owner, wrong-bucket, traversal, query/fragment and unsupported-extension references. Controller
tests use the real ProfileService and ProfileAvatarService with mocked Auth/user/Storage boundaries;
they cover PNG/JPEG bytes and headers, own/other reads, missing/invalid credentials, missing requester,
missing target/photo, invalid UUIDs, safe database/Storage failures, and ignored path/reference query
parameters. The new PostgreSQL test reads another member's persisted photo and confirms reads do
not change account rows; it also rejects a persisted reference in the wrong namespace. All six
avatar PostgreSQL tests passed, including existing own-photo upload, replacement, removal, failure,
rollback and real-servlet upload-limit coverage.

Formatting, compilation and packaging passed. Tracked/staged whitespace checks, new source review,
credential-pattern review and new local documentation links passed. The pre-existing missing
`docs/development-decisions.md` link remains. PostgreSQL ran in disposable local containers with
mocked Supabase Auth/Storage; the private Storage HTTP tests used a local stub. No production data,
live Storage, deployment, schema or frontend code was changed. Frontend checks were not run.
