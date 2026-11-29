# Persistent follows

This ticket adds directed member follows and organization follows within Account/Profile
responsibilities. It resolves the bounded D04 persistence/API gap; D11 membership remains
separate. The historically referenced `docs/development-decisions.md` is absent, so no contents
are assumed. The ticket supplies the relationship requirements and authorizes implementation
after review; broader membership, deletion, feed and privacy decisions remain outside this change.

## Inspection and implementation plan

Work began from clean `main` matching freshly fetched `origin/main`, on
`feature/persistent-follows`. Searches of code in all 65 local/fetched branch references found
no follow persistence tables or Follow classes; branch names and commit subjects also contained
no follow feature. User/profile/organization models, authorization, interests, registration,
social interaction inserts, all V001–V009 migrations, frontend API/profile conventions and test
patterns were reviewed. Organization association and OWNER/ADMIN management are implemented;
the original `organization_members` table and volunteer membership flows are not implemented.
Follows never reuse or create membership relationships.

The bounded plan was to add V010, a controller/service/repository path, sanitized errors/request
validation, unit/controller/PostgreSQL tests and documentation. One repository with a closed
USER/ORGANIZATION scope avoids duplicating three SQL operations and follows the existing interest
JDBC pattern; no new entities, dependencies, service areas or frameworks are needed.

## Database design and migration

[V010__create_follows.sql](db/migrations/V010__create_follows.sql) is forward-only and manual.
It does not change V001–V009 or run at startup.

| Table | Composite primary key | Additional constraints |
| --- | --- | --- |
| `public.user_follows` | `(follower_user_id, followed_user_id)` | Both UUIDs reference `public.users(id)`; CHECK follower differs from followed |
| `public.organization_follows` | `(follower_user_id, organization_id)` | Follower references `public.users(id)`; target references `public.organizations(id)` |

All key columns are UUID NOT NULL. Both tables add only `created_at TIMESTAMPTZ NOT NULL DEFAULT
NOW()`. Primary keys prevent duplicate relationships and index outgoing relationships. Reverse
`(followed_user_id, follower_user_id)` and `(organization_id, follower_user_id)` indexes support
incoming lookups and target FK checks. No counters, JSON lists, membership or role fields are added.

All FKs use ON UPDATE NO ACTION and ON DELETE NO ACTION, matching existing parent-preservation
conventions. Deleting a follow never deletes a user or organization. A parent with follow rows
cannot be deleted until an explicitly reviewed deletion workflow removes those rows. This ticket
adds no account or organization deletion API and no cascade behavior.

Both tables enable RLS, revoke all privileges from PUBLIC/anon/authenticated, and create no browser
policies. PostgreSQL table owners can bypass RLS as in existing migrations; backend permission
review remains necessary. Do not grant browser access to these tables.

Before a separately authorized release, an operator must:

1. Confirm the intended database and reviewed migration history through V009. Resolve any prior
   drift and the existing V004 legacy-role reconciliation gate; never rerun/edit applied versions.
2. Review V010's constraints, indexes and restrictive parent deletion behavior.
3. Apply the complete V010 transaction once through the established manual migration process.
   Existing tables with these names cause failure rather than masking drift.
4. Review the actual JDBC role's schema access, parent SELECT, and follow SELECT/INSERT/DELETE
   privileges plus effective RLS strategy. This migration deliberately grants no runtime role
   privileges or browser policies. Follow access must succeed only through the backend.
5. Verify constraints, RLS and browser revocations before releasing backend code. Record the
   migration version in the team's deployment history. No automatic migration/deployment is added.

## API and identity

| Target | PUT / DELETE / GET path |
| --- | --- |
| Member | `/api/users/{userId}/follow` |
| Organization | `/api/organizations/{organizationId}/follow` |

Send `Authorization: Bearer <access_token>` and no body or query parameters. IDs must be canonical
UUIDs (case insensitive). All methods require `SIP_AUTH_ENABLED=true`, existing database profile
configuration, and a persisted application account. No new environment variables or credentials
are introduced. The default local profile remains database-free.

`FollowService` calls the existing `ProfileService.me` on every request. It validates a single
Bearer header, verifies the token through the existing Supabase authenticated user API, and loads
that verified UUID's account through UserService. It does not decode unverified JWT claims or
accept follower/role identities from the client. The target comes only from the path and must
exist. Only target existence is read; private member/profile fields are never serialized.

PUT returns **204 No Content**, including when already following. An atomic parameterized
`INSERT ... ON CONFLICT (follower_user_id, target_column) DO NOTHING` uses the database's composite
primary key, including under concurrent requests. Repeats preserve the original timestamp.
Other constraint violations are not suppressed. User self-follow is rejected in both service
and SQL. Organization follows require no OWNER/ADMIN association and confer no permissions.

DELETE returns **204 No Content**, including when no relationship exists. A single SQL DELETE
matches both verified follower and path target. Zero affected rows are successful, including
concurrent identical deletes. Writes commit through the existing Spring transaction manager.
Concurrent opposite intentions (PUT versus DELETE) have order-dependent outcomes; there is no
toggle or promise that a prior GET remains current after another transaction commits.

GET returns **200**, reading the relationship with a PostgreSQL EXISTS query:

```json
{"targetId":"b6034174-d377-4ad4-b96a-6777660143e6","following":true}
```

Each viewer's outgoing relationship is independent of every other viewer, including the target's
reciprocal follow. Self-status returns false and self-unfollow returns 204. A missing target returns
404 on all three methods; DELETE idempotency applies to an existing target's absent relationship.
Success and errors have `Cache-Control: no-store`.

## Errors and request rules

Errors use the existing fixed `{ "code": "...", "message": "..." }` envelope. Parser, driver,
SQL and internal exception details never become public messages.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Noncanonical/malformed UUID, any body, or any query parameters |
| 400 | SELF_FOLLOW_NOT_ALLOWED | User PUT targets the viewer |
| 401 | UNAUTHORIZED | Missing, multiple, malformed, invalid or expired Bearer credentials; includes WWW-Authenticate: Bearer |
| 404 | MEMBER_NOT_FOUND | Member target unavailable |
| 404 | ORGANIZATION_NOT_FOUND | Organization target unavailable |
| 405 | METHOD_NOT_ALLOWED | Use GET, PUT or DELETE; Allow also includes HEAD and OPTIONS |
| 429 | AUTH_RATE_LIMITED | Existing Supabase rate-limit mapping |
| 502 | AUTH_RESPONSE_INVALID | Existing invalid upstream response mapping |
| 503 | ACCOUNT_PROVISIONING_REQUIRED | Verified identity has no application account |
| 503 | ACCOUNT_UNAVAILABLE | Existing account lookup unavailable |
| 503 | AUTH_UNAVAILABLE | Existing Auth availability mapping |
| 503 | FOLLOW_UNAVAILABLE | Follow database/transaction failure, including commit failures |
| 500 | INTERNAL_ERROR | Unexpected internal failure |

The dedicated filter rejects bodies by inspecting at most one byte (including chunked requests)
and rejects query parameters before controller execution. Unsupported methods and invalid shapes
can therefore fail before authentication. Otherwise identity/account verification precedes target
UUID validation/existence checks. HEAD uses GET semantics without a response body; OPTIONS retains
existing CORS behavior. Parent deletion races are still constrained by FKs; unexpected persistence
failures return a safe 503 rather than exposing database messages.

## Frontend integration

Frontend code is unchanged. Future API wrappers can reuse `request` in
[`frontend/src/api/auth.ts`](../frontend/src/api/auth.ts) as organization API wrappers do.
Use `/users/${encodeURIComponent(id)}/follow` or `/organizations/${encodeURIComponent(id)}/follow`
relative to the helper's `/api` base, attach the current Bearer token, and supply no body or query.
For PUT/DELETE validate `value === undefined` because 204 has no JSON. For GET validate the exact
target UUID and boolean `following`. Use GET on profile load/reload and after uncertain writes;
never treat browser storage or optimistic UI as authoritative. Handle 401 through the existing
session-expiry path; distinguish 404 from retryable 503. Clear viewer state on sign-out/account
change and cancel stale loads. Do not send a user ID as the follower or access Supabase tables.

## Manual verification with two accounts and an organization

Use an explicitly authorized development environment with reviewed V001–V010 applied, two
provisioned members A and B, and an existing organization X. Obtain separate valid session tokens.
The examples assume shell variables `API` (backend origin), `A_TOKEN`, `B_TOKEN`, `A_ID`, `B_ID`,
and `ORG_ID` already set privately. Do not paste tokens into source, URLs, shared logs or screenshots.

```bash
# A follows B twice: both 204; status true.
curl -i -X PUT "$API/api/users/$B_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl -i -X PUT "$API/api/users/$B_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl "$API/api/users/$B_ID/follow" -H "Authorization: Bearer $A_TOKEN"
# B does not automatically follow A: false.
curl "$API/api/users/$A_ID/follow" -H "Authorization: Bearer $B_TOKEN"
# A cannot follow A: 400 SELF_FOLLOW_NOT_ALLOWED.
curl -i -X PUT "$API/api/users/$A_ID/follow" -H "Authorization: Bearer $A_TOKEN"
# A follows X twice: both 204; status true.
curl -i -X PUT "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl -i -X PUT "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $A_TOKEN"
# B independently follows X.
curl -i -X PUT "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $B_TOKEN"
# Repeated unfollows succeed; A's status becomes false while B's stays true.
curl -i -X DELETE "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl -i -X DELETE "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl "$API/api/organizations/$ORG_ID/follow" -H "Authorization: Bearer $B_TOKEN"
curl -i -X DELETE "$API/api/users/$B_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl -i -X DELETE "$API/api/users/$B_ID/follow" -H "Authorization: Bearer $A_TOKEN"
curl "$API/api/users/$B_ID/follow" -H "Authorization: Bearer $A_TOKEN"
```

After the initial follows, sign out/in as A (obtain a fresh token), reload status and optionally
restart the backend: both relationships must remain true before unfollowing. Check one row per
pair through separately authorized development SQL if needed. If A is a volunteer with no
organization association, compare GET `/api/users/me` before/after following X; association and
roles must be unchanged, and PATCH of X must still return 403. Existing member and organization
GET routes must retain their response shapes. Also verify 401 without/with an expired token,
400 for malformed IDs or a supplied follower body/query, and 404 for a fresh nonexistent UUID.
The authenticated account cannot select any other follower to delete.

## Automated verification

Run `./mvnw verify`, then `./mvnw -Ppostgres-it verify` with Docker and Java 21. Basic tests use
no database or live credentials. `FollowServiceTest` covers service rules, authentication order,
missing targets, canonical IDs and idempotent affected-row handling. `FollowControllerTest` uses
the real service/ProfileService with mocked infrastructure to check all six routes, Auth failures,
provisioning, strict request rules, minimal status, sanitized database/transaction errors and CORS.
`FollowPersistenceIT` applies all real V001–V010 migrations to isolated PostgreSQL 17, verifies
existing rows survive, and tests fresh authenticated reads, independent repository instances,
directionality, multiple followers/organizations, six-way concurrent follows and unfollows,
constraints/defaults, restrictive deletion, indexes, RLS and effective browser-role denial. It
also exercises existing profile/organization reads and verifies following grants no management.

No live Supabase calls, live migration execution, deployment or merge is included. The SQL
migration is prepared for separate operator review and application.

### Local verification — November 29, 2026

| Check | Actual result |
| --- | --- |
| Targeted follows `-Dtest=FollowServiceTest,FollowControllerTest -Dit.test=FollowPersistenceIT -Ppostgres-it verify` | Passed: 18 ordinary and 10 PostgreSQL tests, zero failures/errors/skips |
| Backend `./mvnw verify` with Java 21 | BUILD SUCCESS: 675 tests, zero failures/errors/skips; compilation, packaging and Spotless passed |
| Backend `./mvnw -Ppostgres-it verify` with Java 21 and Docker | BUILD SUCCESS: 675 ordinary and 117 PostgreSQL integration tests, zero failures/errors/skips |
| Frontend `npm ci`, typecheck, lint, format:check | Passed |
| Frontend default `npm test` | 140 passed; one existing ProfileInterests test hit its 5-second timeout |
| Frontend `npm test -- --maxWorkers=1` | All 141 tests passed across 8 files |
| Frontend `npm run build` | Passed; existing bundle-size warning remains |
| Tracked/staged diff whitespace, new-file whitespace/credential review, new documentation links | Passed |

The first sandboxed targeted run could not initialize Mockito because process self-attachment was
blocked. The successful Java 21 runs used approved process/Docker access. The first PostgreSQL
run exposed test-only pooled-connection role leakage; the browser-permission test now resets its
role in a finally block, and all ten targeted integration tests pass. No production configuration
was changed. Frontend sources and tests are unchanged; the default-run timeout and subsequent
single-worker pass are reported separately rather than claiming the default run passed.
The live two-account/organization manual sequence above was documented but not executed.

## Changed files

| File | Purpose |
| --- | --- |
| [V010__create_follows.sql](db/migrations/V010__create_follows.sql) | Add the two constrained, indexed, backend-only relationship tables |
| [FollowController.java](src/main/java/edu/gatech/sip6321/account/follows/FollowController.java) | Map the six endpoints and HTTP success responses |
| [FollowService.java](src/main/java/edu/gatech/sip6321/account/follows/FollowService.java) | Verify accounts, validate targets/self-follow and coordinate transactional operations |
| [FollowRepository.java](src/main/java/edu/gatech/sip6321/account/follows/FollowRepository.java) | Bind SQL parameters for atomic insert, caller-scoped delete and EXISTS reads |
| [FollowStatusResponse.java](src/main/java/edu/gatech/sip6321/account/follows/FollowStatusResponse.java) | Allowlist the target UUID and viewer's status |
| [FollowFailure.java](src/main/java/edu/gatech/sip6321/account/follows/FollowFailure.java) | Define fixed invalid-request and self-follow messages |
| [FollowExceptionHandler.java](src/main/java/edu/gatech/sip6321/account/follows/FollowExceptionHandler.java) | Sanitize feature/Auth/database/transaction failures |
| [FollowRequestFilter.java](src/main/java/edu/gatech/sip6321/account/follows/FollowRequestFilter.java) | Reject bodies, query parameters and unsupported methods with private responses |
| [FollowServiceTest.java](src/test/java/edu/gatech/sip6321/account/follows/FollowServiceTest.java) | Verify business rules and verified-identity scoping |
| [FollowControllerTest.java](src/test/java/edu/gatech/sip6321/account/follows/FollowControllerTest.java) | Verify HTTP, authentication, validation, errors and CORS |
| [FollowPersistenceIT.java](src/test/java/edu/gatech/sip6321/account/follows/FollowPersistenceIT.java) | Exercise real PostgreSQL persistence, constraints, concurrency and access restrictions |
| [docs/api.md](../docs/api.md) | Publish the endpoint contract |
| [docs/data-model.md](../docs/data-model.md) | Document the two-table extension |
| [docs/architecture.md](../docs/architecture.md) | Locate follows within existing Account/Profile responsibilities |
| [docs/security.md](../docs/security.md) | Document identity, authorization and database access boundaries |
| [FOLLOWS.md](FOLLOWS.md) | Record review, design, migration, integration and verification instructions |
