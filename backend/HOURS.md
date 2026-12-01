# SCRUM-72: volunteer hour claims and organization review

Backend-only implementation for SCRUM-72 (epic SCRUM-53), with contracts for SCRUM-73 and
SCRUM-74. No frontend or profile response changes. This document supersedes the historical
DDD hour-submission ambiguities for this feature. The developer approved these rules before
implementation; the original design PDFs remain unchanged.

## Approved rules and limits

Every authenticated, provisioned account, including OWNER/ADMIN accounts, can claim hours for
any existing organization without membership, following or registration. Verified Supabase identity
selects the volunteer. Clients cannot submit another person's identity, status or audit timestamps.
Existing email-verification, legacy-account and provisioning behavior is reused unchanged.

Claims require a strict `YYYY-MM-DD` work date (years 0001–9999), today or earlier in UTC using the
injected server Clock. Hours are JSON numbers represented as Java BigDecimal and SQL NUMERIC(5,2),
0.01–24.00 inclusive with at most two fractional digits. Excess precision is rejected before
PostgreSQL can round it; no floating-point arithmetic is used for persistence. The limit is per
claim, with no daily aggregate cap or duplicate-work detection.

Evidence is required plain text, trimmed, nonblank, at most 2,000 Unicode code points. Multiline
text (LF/CR/tab) is allowed; other ISO control characters and malformed Unicode are rejected.
Display descriptions as text, never trusted HTML. Photographs, uploads and Storage integration
are deferred.

`eventId` may be omitted or null for standalone work. Otherwise the existing INTERNAL or EXTERNAL
event must belong to the selected organization and have ended by the current server instant. The
work date must intersect the event interval `[start, end)` in UTC. An event ending exactly at
midnight does not cover the following date. No registration or attendance proof is required.
Historical event lookup is specific to the supplied ID; global discovery remains upcoming-only.

New claims are PENDING. Only PENDING → APPROVED or PENDING → DENIED is supported. Both decisions
are terminal; only APPROVED means verified volunteer hours. Editing, withdrawal, deletion, reversal,
appeals, resubmission workflows, notifications, automated attendance/approval, public histories,
leaderboards and aggregate hours endpoints are outside this ticket.

## Schema and migration

Additive manual [V012](db/migrations/V012__create_logged_hours.sql) follows V001–V011. Do not edit or
rerun previous migrations, enable automatic schema initialization, or introduce another migration
framework. The application does not apply SQL at startup.

| Column | Type | Nullable / default |
| --- | --- | --- |
| id | UUID | Not null; PK; gen_random_uuid() |
| volunteer_id | UUID | Not null; users FK |
| organization_id | UUID | Not null; organizations FK |
| event_id | UUID | Nullable; events FK |
| work_date | DATE | Not null |
| hours | NUMERIC(5,2) | Not null; 0.01–24.00 |
| description | TEXT | Not null; nonblank, ≤2,000 characters |
| status | VARCHAR(20) | Not null; default PENDING; PENDING/APPROVED/DENIED |
| verified_by | UUID | Nullable; users FK |
| submitted_at | TIMESTAMPTZ | Not null; application server instant |
| updated_at | TIMESTAMPTZ | Nullable; approval/denial instant, API `decidedAt` |

Named constraints require pending reviewer/time to both be null, completed reviewer/time to both
be non-null, reviewer different from volunteer, and decision time at/after submission. All four
foreign keys use ON UPDATE/DELETE NO ACTION. Deletion of referenced users, organizations or events
requires a separately approved retention/deletion workflow; do not cascade-delete hour records.

Indexes cover volunteer/newest-first history, organization/status/oldest-first queues, event FK
lookups and reviewer FK lookups. RLS is enabled; all privileges are revoked from PUBLIC, anon and
authenticated. There are no browser policies or SECURITY DEFINER functions. Backend authorization
is mandatory. The configured JDBC role needs effective SELECT/INSERT/UPDATE and an existing RLS
strategy permitting backend access; table ownership or a previously approved BYPASSRLS role may
satisfy that strategy. Grants alone do not bypass RLS. Never disable RLS or broaden browser grants.
See [Supabase's RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security).

Approved differences from DDD Figure 16: required work date; optional event association; required
text evidence; positive hours capped at 24 per claim; nullable pending decision timestamp; current
OWNER/ADMIN review authority; no self-review; terminal decisions; photographic evidence deferred.
Original `verified_by` and `updated_at` names are retained. `updated_at` is not a general edit time.

## Authentication, privacy and transactions

All four operations require one valid `Authorization: Bearer <access_token>` and an existing
application account through ProfileService/OrganizationAuthorization. Provider/provisioning error
codes, statuses and fixed messages are preserved. Global roles and user-editable Auth metadata
cannot authorize review. Organization verification is not required.

Personal history is scoped to the verified volunteer UUID, independent of their current organization.
Only the caller's current persisted OWNER/ADMIN organization determines queue/decision scope.
A manager's own claim is visible in the queue but has `canReview: false`. No account email, bio,
interests, global role or unrelated history is exposed. An organization with one manager needs a
different authorized manager to decide that manager's claim. There is no self-review/admin bypass.

Submission runs in a write transaction: verify account, validate work date and organization, lock
the optional event FOR SHARE, validate its organization and interval, insert PENDING with null
reviewer/decision time, return the persisted projection. Organization existence uses FOR KEY SHARE.
Future event-update functionality must preserve or explicitly reconcile existing claims. Event and
organization consistency is enforced transactionally, not through a cross-table CHECK or a new
composite events constraint.

Queue and decision transactions recheck persisted manager association using users FOR SHARE,
which conflicts with admin removal. They are write-capable transactions because PostgreSQL forbids
row locks in enforced read-only transactions. Decisions then lock only the scoped claim FOR UPDATE,
check self-review and pending status, and perform a conditional update with organization, pending
status and non-self-review predicates. Exactly one updated row is required. Lock order is reviewer
account then claim. Concurrent competing decisions yield one winner and a 409 loser. Role removal
that commits first blocks subsequent decisions even when the token remains valid. Rollback leaves
no partial decision. SQL values are bound parameters; query identifiers/order are fixed choices.

Audit times come from Clock, UTC truncated to PostgreSQL microseconds. Persisted values are returned.
Submission time and claim details never change on review. A server time before submission fails
safely with 503. There are no live database calls in the ordinary test/build workflow.

## API contracts

Enabled with existing `SIP_AUTH_ENABLED=true`; no new variables, Auth/SMTP settings or buckets.
All responses have `Cache-Control: no-store`; 401 adds `WWW-Authenticate: Bearer`.
Existing CORS handling is preserved.

| Method | Path | Success |
| --- | --- | --- |
| POST | `/api/users/me/hours` | 201; personal claim |
| GET | `/api/users/me/hours` | 200; personal page |
| GET | `/api/organizations/me/hours` | 200; review page |
| PATCH | `/api/organizations/me/hours/{claimId}/decision` | 200; review claim |

POST and PATCH require `Content-Type: application/json`. JSON must be one object. Unknown/protected
properties, duplicate properties, trailing JSON, malformed UUIDs and wrong value types are rejected.
Only the following five POST fields are accepted:

```json
{
  "organizationId": "00000000-0000-0000-0000-000000000001",
  "eventId": null,
  "workDate": "2026-11-29",
  "hours": 3.50,
  "description": "Sorted food donations."
}
```

Only `eventId` is optional. A personal claim response has exactly these fields, including nulls:

```json
{
  "id": "00000000-0000-0000-0000-000000000010",
  "volunteerId": "00000000-0000-0000-0000-000000000020",
  "organizationId": "00000000-0000-0000-0000-000000000001",
  "organizationName": "Community Food Bank",
  "eventId": null,
  "eventTitle": null,
  "workDate": "2026-11-29",
  "hours": 3.50,
  "description": "Sorted food donations.",
  "status": "PENDING",
  "verifiedBy": null,
  "submittedAt": "2026-11-30T12:00:00.123456Z",
  "decidedAt": null
}
```

Review responses add exactly `volunteerFirstName`, `volunteerLastName`, `canReview` to that object.
`canReview` is true only for pending claims submitted by someone other than the requesting manager.
It is a UI hint; every PATCH independently checks authorization. Names and organization/event titles
are current joined summaries rather than immutable snapshots. Claims remain available in personal
history after organization association changes.

Both GET operations accept `page` (default 0, integer 0–10000), `size` (default 20, integer 1–100),
and `status` (PENDING/APPROVED/DENIED, case sensitive). Duplicate/unknown query parameters, blank or
invalid values are rejected. Personal status omission means all states. Organization status omission
means PENDING; explicit APPROVED/DENIED gives private organization review history.

Personal order is `submitted_at DESC, id DESC`; organization order is `submitted_at ASC, id ASC`.
Filtering and authorization precede pagination. A single joined query fetches at most size+1 rows,
returns at most size, and determines hasNext without count queries or N+1 lookups.

```json
{"items": [], "page": 0, "size": 20, "hasNext": false}
```

Empty pages return 200. Offset pagination may shift between requests as claims are submitted/decided.
Do not derive verified-hour totals from one page of history; a dedicated aggregate needs its own contract.

PATCH accepts exactly `{"status":"APPROVED"}` or `{"status":"DENIED"}`. It cannot modify hours,
work date, evidence, event, organization, volunteer identity, reviewer identity or timestamps.
Returns the persisted review representation, with selected status, verified reviewer UUID and decidedAt.
A repeated decision returns 409; missing and other-organization claims share the same scoped 404.

### Error envelope

```json
{"code":"INVALID_HOURS","message":"Hours must be between 0.01 and 24.00 with at most two decimal places."}
```

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Malformed JSON, unknown/protected/duplicate fields, invalid IDs/query parameters |
| 400 | INVALID_HOURS | Missing/wrong number, range or precision |
| 400 | INVALID_WORK_DATE | Missing, invalid or future work date |
| 400 | INVALID_DESCRIPTION | Missing, blank, oversized or disallowed evidence |
| 400 | INVALID_EVENT | Organization mismatch, incomplete event or incompatible date |
| 400 | INVALID_DECISION | Status other than APPROVED/DENIED |
| 401 | UNAUTHORIZED | Missing/invalid Bearer identity |
| 403 | FORBIDDEN | Not a current manager for the organization |
| 403 | SELF_REVIEW_FORBIDDEN | Acting reviewer submitted the claim |
| 404 | ORGANIZATION_NOT_FOUND | Submission organization missing |
| 404 | EVENT_NOT_FOUND | Supplied event missing |
| 404 | HOUR_CLAIM_NOT_FOUND | Missing or outside reviewer's scope |
| 405 | METHOD_NOT_ALLOWED | Unsupported route method |
| 409 | HOUR_CLAIM_ALREADY_DECIDED | Terminal claim |
| 415 | UNSUPPORTED_MEDIA_TYPE | Unsupported content type |
| 503 | HOURS_UNAVAILABLE | Database/transaction failure or unsafe backwards clock |
| 500 | INTERNAL_ERROR | Unexpected error |

Existing provider and account errors remain as documented in [profile](PROFILE.md) and
[email verification](EMAIL_VERIFICATION.md). Error messages never include SQL, driver exceptions,
request evidence, tokens or private records. Request/claim toString implementations are redacted.

## Manual migration and release instructions — developer action only

No live SQL, Supabase configuration changes, deployment or release was performed for this work.
Before applying SQL, confirm the correct existing SIP Supabase project, V001–V011 application,
expected users/organizations/events structure, migration-number availability, absence of logged_hours,
independent review of V012/rules, successful disposable PostgreSQL tests, and backup/recovery readiness.
If anything differs, stop and report it rather than overwriting or reconciling data automatically.

Read-only preflight:

```sql
SELECT current_database(), current_user, to_regclass('public.logged_hours');
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema='public' AND table_name IN ('users','organizations','events')
ORDER BY table_name, ordinal_position;
```

After review, the developer manually executes only the complete V012 script in the existing project's
SQL Editor. It uses BEGIN/COMMIT and deliberately fails if the table already exists. Never rerun
V001–V011 or create another project. If deployment follows merge automatically, coordinate migration
before serving the new hours routes. No new environment variables or Storage/Auth/SMTP changes.

Read-only post-migration verification (do not use volunteer data):

```sql
SELECT to_regclass('public.logged_hours');
SELECT column_name, data_type, is_nullable, column_default, numeric_precision, numeric_scale
FROM information_schema.columns WHERE table_schema='public' AND table_name='logged_hours'
ORDER BY ordinal_position;
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid='public.logged_hours'::regclass ORDER BY conname;
SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname='public' AND tablename='logged_hours' ORDER BY indexname;
SELECT relrowsecurity FROM pg_class WHERE oid='public.logged_hours'::regclass;
SELECT policyname, roles, cmd FROM pg_policies
WHERE schemaname='public' AND tablename='logged_hours';
SELECT r, p, has_table_privilege(r,'public.logged_hours',p) AS permitted
FROM unnest(ARRAY['anon','authenticated']) r
CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p;
-- Run in the actual backend JDBC session, not merely as SQL Editor's privileged user:
SELECT current_user, p, has_table_privilege(current_user,'public.logged_hours',p) AS permitted
FROM unnest(ARRAY['SELECT','INSERT','UPDATE']) p;
SELECT r.rolname, r.rolsuper, r.rolbypassrls,
       pg_has_role(current_user,c.relowner,'USAGE') AS effective_table_owner,
       row_security_active('public.logged_hours'::regclass) AS rls_active_for_session
FROM pg_roles r CROSS JOIN pg_class c
WHERE r.rolname=current_user AND c.oid='public.logged_hours'::regclass;
```

Compare columns/constraints/indexes with V012; expect RLS true, zero policies, all browser access false,
and effective backend privileges/access consistent with the existing role strategy. The local test
role verifies backend behavior, not the live JDBC role. Live effective access still needs developer
verification; do not fix errors by disabling RLS or broadening grants.

A backend rollback leaves the separately applied additive table and all claims intact. It does not
undo migration application. Do not drop the table as routine rollback; retain data for a later approved
roll-forward or retention plan. Rollback can temporarily make hours unavailable through the API.

## Manual API verification — after separately authorized migration/application startup

Use controlled development accounts: Volunteer A/B, Organization A OWNER/ADMIN and Organization B
OWNER/ADMIN. Reuse approved development accounts, keep credentials/tokens private, and never modify
unrelated teammate records. Obtain tokens through the existing login flow. Configure shell variables
privately: API, VOLUNTEER_TOKEN, OWNER_TOKEN, ADMIN_TOKEN, OTHER_ORG_TOKEN, ORG_ID and CLAIM_ID.
Adjust workDate to today or earlier in UTC.

```sh
curl -X POST "$API/api/users/me/hours" \
  -H "Authorization: Bearer $VOLUNTEER_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"organizationId\":\"$ORG_ID\",\"workDate\":\"2026-11-29\",\"hours\":3.5,\"description\":\"Sorted food donations.\"}"
curl "$API/api/users/me/hours?page=0&size=20" -H "Authorization: Bearer $VOLUNTEER_TOKEN"
curl "$API/api/organizations/me/hours?page=0&size=20" -H "Authorization: Bearer $OWNER_TOKEN"
curl -X PATCH "$API/api/organizations/me/hours/$CLAIM_ID/decision" \
  -H "Authorization: Bearer $OWNER_TOKEN" -H 'Content-Type: application/json' -d '{"status":"APPROVED"}'
# Use a different pending CLAIM_ID for denial:
curl -X PATCH "$API/api/organizations/me/hours/$CLAIM_ID/decision" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' -d '{"status":"DENIED"}'
```

Expect 201/PENDING/null reviewer and decidedAt on submit; 200 for lists; 200 with correct reviewer,
server decidedAt and unchanged submission details on decision. Completed claims leave the default
pending queue and remain in volunteer history. Also test eligible event linkage, history isolation,
organization isolation, ordinary-volunteer rejection, other-organization 404, self-review 403,
repeat-decision 409, invalid amounts/future dates/event mismatch 400, missing authentication 401,
and unchanged existing application flows. No live manual verification has been performed here.

## Frontend handoff

SCRUM-73: reuse existing organization discovery, optionally prepopulate organization/event/workDate
from My Events, POST claims, preserve form input on validation failure, load paginated private history,
and show all three states. Only approved claims are verified hours. A linked event still needs to
have ended and cover the selected UTC date. No photo upload or profile aggregate is supplied.

SCRUM-74: load the organization's default pending queue, show volunteer names, hours, date, evidence
and optional event title. Disable actions when canReview is false. Submit a single decision status,
refresh after success, and preserve visible pending claims/show the server error on failure. Handle
409 by refreshing, and handle permission changes/expired sessions. UI hints never replace server checks.

## Automated verification

Verification results are recorded after the final test runs below. All PostgreSQL tests use disposable
PostgreSQL 17 Testcontainers and mocked Supabase authentication; ordinary tests need no database.

## Implementation inventory and review handoff

Work is on `feature/SCRUM-72-define-and-implement-hour-claims-and-review-apis`, based on
`24d2f6d4360ee82ad154f6e5b558b330bd5e1a5e` (merged SCRUM-67 PR #59). Remote main and the feature
branch matched this revision during preflight. No overlapping hours migration was present.

Created 20 files:

- This [HOURS.md](HOURS.md) and [V012](db/migrations/V012__create_logged_hours.sql).
- In [the hours package](src/main/java/edu/gatech/sip6321/hours/): HourClaimController.java,
  HourClaimService.java, HourClaimRepository.java, HourClaimStatus.java, SubmitHourClaimRequest.java,
  ReviewHourClaimRequest.java, HourClaimResponse.java, HourReviewResponse.java, HourClaimPage.java,
  HourClaimFailure.java, HourClaimExceptionHandler.java, HourClaimRequestFilter.java and HourClaimJson.java.
- In [the hours tests](src/test/java/edu/gatech/sip6321/hours/): HourClaimServiceTest.java,
  SubmitHourClaimRequestTest.java, ReviewHourClaimRequestTest.java, HourClaimControllerTest.java
  and HourClaimPersistenceIT.java.

Modified five existing documentation files: [README](../README.md), [API](../docs/api.md),
[data model](../docs/data-model.md), [security](../docs/security.md) and
[user flows](../docs/design/user-flows.md). Existing migrations, frontend code, dependencies,
configuration templates and original PDFs remain unchanged. The default local profile remains
database-free. The historical decision register and readiness-report links were already missing;
no replacement content was invented. The Iteration Plan PDF was not present locally.

Suggested PR title:

`SCRUM-72: Implement volunteer hour claims and organization review APIs`

Suggested PR description:

Implement authenticated volunteer-hour claim submission, personal claim history, organization review
queues, and transactional approval/denial. Add manual additive V012 for logged_hours with work dates,
optional completed-event linkage, required text evidence, status constraints and reviewer audit data.
Enforce current organization OWNER/ADMIN authority, prohibit self-review and prevent competing or
repeated decisions from overwriting completed claims. Include unit/controller and real PostgreSQL
migration, persistence, rollback, privacy and concurrency tests, API contracts, manual migration
instructions and SCRUM-73/74 handoff. No frontend changes, live migration or deployment are included.

All work remains uncommitted for independent review. No commit, push, PR creation, merge, Jira
mutation, live Supabase SQL/configuration changes or deployment was performed.

### Final verification record — November 30, 2026

| Executed command (from backend) | Ordinary tests | PostgreSQL tests | Result |
| --- | --- | --- | --- |
| `./mvnw -Dtest=HourClaimServiceTest,SubmitHourClaimRequestTest,ReviewHourClaimRequestTest,HourClaimControllerTest test` | 81 initially passed; final expanded focused run below has 84 | Not requested | Passed |
| `./mvnw spotless:apply` | Not applicable | Not applicable | Passed; only new hours Java files formatted |
| `./mvnw -Ppostgres-it -Dtest=HourClaimServiceTest,SubmitHourClaimRequestTest,ReviewHourClaimRequestTest,HourClaimControllerTest -Dit.test=HourClaimPersistenceIT verify` | 84 passed | 29 passed | BUILD SUCCESS |
| `./mvnw verify` | 856 passed | Not requested | BUILD SUCCESS |
| `./mvnw -Ppostgres-it verify` | 856 passed | 164 passed | BUILD SUCCESS |

All final successful runs had zero failures, errors and skips. Both full commands passed Java
formatting and packaging. Ordinary verification includes the database-free local-profile startup
smoke test and existing authentication, profile, organization, opportunity, registration, search,
social, follow and interest regressions. Full integration verification uses the existing disposable
PostgreSQL infrastructure; the new hours suite applies the actual complete V001–V012 chain.

The 29 new PostgreSQL cases cover migration types/constraints/indexes/RLS/effective browser
privileges, submission and linked-event rules, persistence/privacy/pagination, self-review and
current manager authorization, removed managers' historical access, terminal decisions, exact
reviewer/time persistence, rollback, competing decisions, stale-authority rechecking, permission
locks versus removal, and event locks versus modification. Latches/barriers and PostgreSQL lock
timeouts control concurrency; timing-dependent sleeps are not the synchronization mechanism.

Earlier development runs caught a mistaken column-count assertion, an overly specific Spring
exception-class expectation for PostgreSQL lock timeouts, a Mockito restubbing issue and formatting
during edits. These were corrected before the final passing runs. The lock tests assert SQLSTATE
55P03 rather than assuming a particular Spring exception translation.

Git unstaged/staged whitespace checks and separate new-file whitespace/credential-pattern review
passed. New documentation links resolve; the historical missing links noted above remain unchanged.
No frontend checks were rerun because no frontend files changed. Live JDBC grants, live migration,
Supabase Auth smoke tests and deployment were deliberately not verified or performed.

The original PDF remains unchanged. A fresh PDFKit text extraction was blocked by the host's Swift
compiler/SDK mismatch; the DDD schema transcription in the repository and the explicitly approved
plan supplied the design comparison. No contents of the absent Iteration Plan were assumed.

## Verified hours on profiles

Signed-in, provisioned members can read the verified summary for any member or organization profile.
These reads use the existing V012 table and indexes. Each total includes every approved claim in
scope, including approved claims beyond the private history page size. Existing profiles with no
approved claims return zero. Unknown profile IDs return 404.

- `GET /api/users/{userId}/volunteer-hours` returns `{totalHours, organizations}`. Each organization
  entry contains `organizationId`, `organizationName`, and `hours`. Entries sort by hours descending,
  then by name and ID. An empty breakdown is an empty array.
- `GET /api/organizations/{organizationId}/volunteer-hours` returns `{totalHours}` across all
  volunteers for that organization.

Both responses use `Cache-Control: no-store`. The summary routes expose only aggregates and
organization names and IDs. Individual claim and review permissions retain their existing behavior.
