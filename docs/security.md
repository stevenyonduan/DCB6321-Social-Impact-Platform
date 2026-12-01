# Security and privacy

## Authenticated search visibility (SCRUM-67)

The [search API](../backend/SEARCH.md) reuses verified Supabase identity and provisioned-account
checks. All members, including managers and the caller, are discoverable through approved member
fields. People matching excludes email, roles, private organization association and personal
interest selections. Organizations retain existing visibility regardless of verification status;
global opportunity search includes only starts strictly after the server cutoff. Only approved
names/titles, bios/descriptions and organizer interest labels affect matching. Venue, registration
URLs and creator information are excluded. Parameterized backend SQL applies ranking and paging;
responses expose existing allowlisted DTOs and private image references, never signed URLs or
internal scores. Search adds no account writes, browser grants, RLS/Storage changes or query logs.
All search successes and errors use no-store. Keep query strings and tokens out of request logs.

> **Current SCRUM-31 contract:** [Email verification and deferred provisioning](../backend/EMAIL_VERIFICATION.md)
> supersedes earlier automatic-confirmation signup, immediate signup sessions and read-only login
> descriptions below. Signup returns 202 VERIFICATION_REQUIRED with no profile/session; verification
> and resend use dedicated endpoints. Confirmed eligible users provision on password login.
> Protected requests require authoritative confirmation plus an application profile.
> Existing permissions remain intact. Earlier implementation and verification records are historical.


## Persistent follows

[Follows](../backend/FOLLOWS.md) reuse ProfileService's Supabase verification and persisted account
lookup on every call. The follower always derives from that account; supplied bodies and query
parameters are rejected. Target UUIDs are validated and checked for existence. User self-follow
is forbidden by service and CHECK constraint; composite primary keys and targeted atomic inserts
prevent duplicates. Deletes match only the caller's pair; status exposes only targetId/following.
Organization follows grant no membership or management rights. V010 enables RLS and revokes all
PUBLIC/anon/authenticated privileges without browser policies. Effective backend JDBC grants/RLS
require operator review. Errors are sanitized, including transaction failures, and responses use
no-store. NO ACTION FKs preserve parents until an approved deletion workflow removes relationships.

## Global opportunity discovery

`GET /api/opportunities` verifies the Bearer token and provisioned account through the existing
ProfileService/OrganizationAuthorization account path on each request. All application accounts,
including volunteers with no organization membership, can discover upcoming events across
organizations. Filters do not grant management rights or use personal interest selections.
The dedicated card DTO exposes event details and organizer ID/name while omitting creator,
account and private management data. SQL parameters are bound; errors are sanitized and responses
use no-store. Additive V009 supplies only a global start/ID index, preserving RLS and browser
revocations. [Full discovery contract](../backend/OPPORTUNITIES.md#global-upcoming-discovery).

## Approved internal registration authorization

[Registration](../backend/EVENT_REGISTRATIONS.md) reuses ProfileService's Supabase token verification
and persisted account lookup on every call. STANDARD, OWNER and ADMIN can register/cancel only as
themselves; no supplied identity, organization or role authorizes a mutation. Nonempty mutation
bodies are rejected. Attendees require OrganizationAuthorization.manager and an event whose
organization matches the current persisted association; global roles grant no override. Responses
omit emails and other private account fields, and all registration responses use no-store.
INTERNAL-only/future-start checks run in the service against server Clock; cancellation is own-row
only and forbidden at/after start. Status and personal lists preserve historical registrations.
V005 uses unique event/user pairs for concurrency, NO ACTION FKs, RLS, no browser policies and
revokes PUBLIC/anon/authenticated access. Atomic insert and user-scoped DELETE avoid duplicate or
cross-user writes. Database/transaction errors use fixed sanitized messages, including commit
failures. Existing SQL/bind/exception logging suppression remains. Effective JDBC grants and RLS
must be reviewed before deployment; no production access or new secrets/configuration is added.

## Current organization-management authorization

The newly approved [organization-management contract](../backend/ORGANIZATION_MANAGEMENT.md)
supersedes the global ORGANIZATION-role checks and proposed organization permission matrix below.
Verified persisted organization OWNER/ADMIN roles authorize matching organization profile writes
and publication. Only OWNER can add/remove ADMINs; global ADMIN grants no override. Everyone keeps
volunteer access. Following, event registration and verification grant no management authority.

A shared service helper reuses ProfileService/Supabase verification. Conditional database claims
prevent concurrent account assignment; membership and audit writes commit together. Subsequent
requests use fresh persisted permissions after removal. Strict DTOs reject supplied owner/role/
organization/verification identities. OWNER-only email lookup uses identical unavailable-target
conflicts and a bounded 10-attempt/60-second per-instance throttle. Only an OWNER can see email and
avatar details for ADMINs in their own organization’s management list.
The backend-only audit table has RLS and no browser grants. See the guide for residual eligibility
inference, replica/restart throttle limits, required notification and incorrect-addition recovery.
No general user directory, Auth-user creation, or external messaging is added.

## Historical signup decision — superseded by SCRUM-31

The project owner subsequently approved a single-step backend signup with Supabase email
confirmation disabled. Signup validates the returned bearer session through Supabase's authenticated
user API before creating a STANDARD account, then returns an allowlisted session only after the
application transaction commits. It does not prove email ownership. Persistent partial failures
require operator reconciliation; Auth identities are never deleted as compensation. See the
[signup security, setup, and recovery contract](../backend/SIGNUP.md). This supersedes earlier
verification/completion proposals for signup only. General protected-route JWT/authorization design
below remains separate; the backend ticket adds no general authentication filter. The subsequently authorized frontend integration uses these endpoints and Supabase session lifecycle management.

The subsequently approved [authenticated profile endpoint](../backend/PROFILE.md) verifies each
Bearer token through Supabase's authenticated user API using the existing Auth client, then reads
only that verified UUID's application account. It does not use locally decoded JWT claims or add
a general security filter. Own-profile email and the other existing account fields are explicitly
authorized by this ticket; public profile exposure and broader authorization remain unresolved.

Authority: DDD pp. 7 and 19, the approved roles/schema on pp. 12–18, and the user's explicit password correction. Detailed policies below marked **PROPOSED** need team review; the starter implements no authentication or permission system.

## Authentication and password correction

Supabase Auth must manage passwords and sessions. The plaintext-password sentence on DDD p. 7 is superseded; no raw password belongs in application tables, source, logs or API responses. Flag the PDF for correction (D01). Supabase stores salted password hashes through Auth; the application delegates this responsibility rather than storing raw passwords or maintaining a second password store. Supabase documents its [password security](https://supabase.com/docs/guides/auth/password-security); do not implement a separate password store.

React obtains a Supabase session; Spring verifies bearer access-token signatures using the project's configured signing keys, expected issuer/audience and expiry. Resolve the validated `sub` to `users.id`; do not merely decode a JWT or trust body IDs/roles. Validate signing configuration against [Supabase signing-key documentation](https://supabase.com/docs/guides/auth/signing-keys), including key rotation. Fail closed on invalid/expired tokens or missing profile. Signing algorithm, lifecycle, account creation synchronization and role provisioning are D07. Frontend checks are advisory; backend authorization is mandatory on every protected request.

## Authorization boundaries

The subsequently approved [organization profile API](../backend/ORGANIZATIONS.md) resolves a
bounded portion of D02: authenticated application accounts may read the six organization profile
fields. Authenticated creation grants OWNER to a registered account with null organization
association/role and preserves its global role. Conditional claims, organization insertion and audit
commit in one transaction. Clients cannot supply identity, role, association or verification.
Only organization OWNER/ADMIN with a matching persisted association can edit or publish;
global ADMIN grants no override. V002/V004 preserve backend-only application-table access.
Signed-in application accounts can also read the catalog labels shown on an organization's profile.
The read returns only the selected interest IDs and labels. Organization interest writes follow the
same matching OWNER/ADMIN rule as profile edits.

The design requires login for platform access, distinct STANDARD/ADMIN/ORGANIZATION permissions, private saved posts, moderation of posts/comments and authorized organization management/verification. Exact matrix is **PROPOSED**, pending D02:

| Role | Intended permitted actions | Boundary |
| --- | --- | --- |
| STANDARD | Own profile/interests, own RSVP/membership, own posts/comments/interactions, own hours and participant messages | Cannot assign role, organization ownership or verification identity |
| ORGANIZATION | Own account plus authorized organization profile/events and hour review | Must match `users.organization_id`; membership alone grants no management rights |
| ADMIN | Authorized moderation; organization events and hour review where assigned | Global-vs-organization scope remains unresolved; never infer universal access |

Resource ownership must be checked after identity validation. Derive author/sender/volunteer/reviewer IDs from identity. Verify each event and hour record belongs to the organization the reviewer can manage. Do not let a user promote themselves or set `is_verified`. **PROPOSED:** forbid self-verification and only transition PENDING submissions once; clarify review reversals (D10). Authorize organization-linked posts separately from ordinary posts.

The subsequently approved [opportunity API](../backend/OPPORTUNITIES.md) extends the bounded D02
policy: only a persisted organization OWNER or ADMIN with an existing associated organization may
publish. Both organization and creator IDs derive from the verified account; protected fields
are rejected. Global ADMIN alone has no override, and is_verified is not a publication prerequisite. Any
authenticated application account may list an organization’s events. V003 enables events RLS,
revokes browser-role privileges and adds no browser policies. Registration type does not change any permission. The approved
PR #19 extension validates future starts against an injected server clock, rejects client time,
and lists only upcoming events in SQL while retaining historical rows. EXTERNAL registration
URLs are untrusted references: the API validates absolute HTTP(S), host, credentials, ports, and
unsafe control/Unicode characters without fetching or granting volunteer-data access. HTTP is
permitted; HTTPS is recommended. A future frontend must show the destination domain, use safe
external links, avoid automatic redirects and transmitting tokens/sensitive data, and never count
a link click as registration. INTERNAL is the omission default; internal rows are now handled by
the V005 registration API above. No external provider integration is implemented. Broader
ADMIN/verification and D06 Storage policy remain open.

## Data privacy and moderation

Only return public profile fields approved by the team; email, saved items, private account data and hour histories require explicit access policy. Message reads are limited to sender/recipient; never grant automatic administrator access to message contents. DDD specifies admin monitoring of posts/comments, not messages. Proposed deletion endpoints require approved moderation scope, delete/FK behavior and audit/retention rules before implementation. Avoid token, message content, database URL/password and personal-data logging. Use parameterized database access and output escaping; do not render user text as trusted HTML.

## Files and transport

Managed profile photos are stored in a dedicated private Storage bucket (bounded D06 decision).
Avatar writes derive the owner and Storage object namespace from the verified session.
`GET /api/users/{userId}/avatar` allows any verified, provisioned application member to read another
member's uploaded profile photo: the backend retrieves the target through UserService, checks the
persisted reference with `ProfileAvatarStorage.owns(targetId, reference)`, and downloads privately.
Client parameters cannot select arbitrary Storage objects, buckets or external URLs. Responses
contain only image bytes with no-store and nosniff, never Storage credentials or public/signed URLs.
The own-photo GET shortcut and deletion restrictions to the caller's managed namespace remain.
Account owners can replace or clear their own photo; failed replacements
preserve the current reference. The cleanup callbacks may leave orphans if Storage is unavailable
or the transaction outcome cannot be determined. See the [avatar API contract](api.md#own-profile-photo).

JPEG/PNG images and file type/size validation are approved (DDD p. 19). **PROPOSED safeguards:** inspect actual file signatures, enforce a team-approved byte limit server-side, generate object names, check ownership, restrict buckets and MIME types, and use authorized access/signed URLs for private message files. A browser-supplied MIME type or URL alone is insufficient. Bucket policy, limits, retention and the mismatch between signed URL length/lifetime and `VARCHAR(255)` references are D06. Do not invent volunteer-evidence storage.

HTTPS is required for hosted frontend/API/Auth/Storage traffic. Per the October 29, 2026 university-project deployment request, Render supports `sslmode=require`: database TLS encryption is mandatory, but this mode does not verify the server certificate or hostname and needs no separate CA file. Optional `sslmode=verify-full` remains supported with a trusted CA file; see [deployment configuration](../backend/ACCOUNTS.md#render-account-table-access). Loopback HTTP is acceptable for the scaffold. The backend supports optional exact-origin CORS configuration for `/api/**`; use the Vite development proxy locally. Rate limits and session storage strategy still require review.

## Configuration and database access

Actual `.env` files and credentials are ignored. Only public API URLs and Supabase publishable keys may use `VITE_*`; all such values become public build assets. Never put database passwords, signing secrets or Supabase service-role/secret keys in frontend code. Spring reads exported environment variables; it does not automatically load `.env`. Use separate development credentials, rotate any exposed secrets and avoid printing them in logs.

The [account persistence ticket](../backend/ACCOUNTS.md) adds an internal JPA entity/repository/service and V001, which the project owner successfully applied manually in Supabase. The users table has its Auth UUID foreign key and RLS enabled by that migration, with browser-role table access revoked and no browser policies introduced. No account endpoints, passwords, or live credentials are added. Database integration is opt-in; no startup SQL runs. All 70 backend tests passed locally, including 10 tests against an isolated PostgreSQL container; the coding agent did not connect to Supabase. Live Render account-table permissions remain unverified. Backend access should use least-privilege database roles and parameterized queries. Broader Data API access and how Storage policies consume identity remain D09 decisions. Do not treat a privileged backend database connection as user authorization. Basic builds/tests remain credential-free.

## Frontend authentication integration

The user approved persistent browser sign-in across reloads. The frontend sends signup/login
to Spring, adopts the returned access/refresh tokens through the official Supabase browser
client, and uses its standard persistent localStorage session lifecycle with automatic refresh.
This makes tokens accessible to JavaScript: preserve React output escaping and avoid raw HTML,
request/header/body logging, or third-party scripts that can read credentials. Passwords are
not stored in app state or browser storage. Public project URL/publishable key are the only
Supabase settings exposed to Vite. The browser performs no direct application-table operations.

Stored sessions are only credentials, never proof of authorization. The frontend obtains the
application profile from authenticated `/api/users/me` before showing the homepage and clears
private UI on sign-out or expiry. Logout targets the current session, clears this browser even
when remote revocation fails, and reports remote failure. Already-issued access tokens can
remain valid until expiry; logout does not promise immediate token invalidation or sign-out on
other devices. Full backend resource authorization remains required for future features.

## SCRUM-72: private hour claims

[Hours](../backend/HOURS.md) uses the existing verified account path. Volunteers can submit only for
selves and list only their own claims. Queue/decision scope derives from the current persisted
OWNER/ADMIN organization, not global roles, follows, memberships or editable Auth metadata. The
manager's account is rechecked under FOR SHARE before organization reads/decisions; role removal
conflicts with that lock. Claim decisions then acquire scoped FOR UPDATE locks and use conditional
pending/non-self-review updates. Self-review is always forbidden, decisions terminal, and concurrent
reviewers cannot overwrite the winner's identity/time. Backwards audit time fails safely.

V012 enables RLS and revokes PUBLIC/anon/authenticated privileges without browser policies or SECURITY
DEFINER functions. Backend JDBC access must be reviewed separately; no privilege broadening is added.
Requests reject duplicate/unknown/protected fields and invalid query parameters. SQL is parameterized,
responses are allowlisted/private/no-store, 401 carries a Bearer challenge, and failures use sanitized
fixed messages. Description text is not trusted HTML, and request/claim toString output is redacted.
No public history, live migration, credentials, Storage changes or frontend code are introduced.

## Verified hours on profiles

The signed-in profile summaries expose totals for approved hours. Member summaries also expose
approved subtotals by organization. Organization summaries expose one total across volunteers.
Claim evidence, dates, identities of individual contributors in organization totals, and review
history remain behind their existing scoped endpoints. No browser grants or RLS policies changed.
