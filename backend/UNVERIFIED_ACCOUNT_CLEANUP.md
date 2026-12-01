# Unverified account cleanup — SCRUM-30

## Scope and implementation

[V013](db/migrations/V013__unverified_account_cleanup.sql) installs private, invoker-only
PostgreSQL maintenance functions. It performs no cleanup during installation and creates no Cron
job. There are no application/frontend changes, dependencies, REST endpoints or background workers.
The operator separately enables the proposed hourly `sip-unverified-account-cleanup` job after
independent review. Render/Vercel uptime does not control the job.

This extends [SCRUM-31](EMAIL_VERIFICATION.md). Pending signup has no application profile/session;
inline OTP completion can provision/login, and standalone verification can leave a legitimate
confirmed Auth-only identity. Both confirmed states are excluded. Existing account permissions,
organization OWNER/ADMIN roles and all application data remain protected.

The installing maintenance role owns the new schema/functions and is the only role granted access.
All five functions use `SECURITY INVOKER`, controlled `search_path=pg_catalog`, schema-qualified
relations and `row_security=off`. The last setting **does not bypass RLS**: it raises an error when
RLS would filter required reads, preventing false absence checks. PUBLIC, anon and authenticated
receive no schema/function access. No role receives new Auth, Storage or application privileges.
Installer default-ACL grants to other roles are stripped from these new maintenance objects too;
preexisting objects and role/table grants are unchanged.
Do not expose `sip_maintenance` in the Data API. An existing authorized maintenance role must have
effective access to the required tables; do not solve permission failures by broadening browser or
backend grants or changing functions to SECURITY DEFINER.

## Eligibility and cutoff

One internal predicate serves preflight, candidate selection and deletion recheck. Every condition
is required:

| Evidence | Required state |
| --- | --- |
| Confirmation | `email_confirmed_at`, `phone_confirmed_at`, `confirmed_at` all NULL |
| Original age | finite non-NULL Auth `created_at`, at/after rollout and at/before reference minus **168 hours** |
| Identity | explicitly nonanonymous, non-SSO, nonempty email with a conservative nonwhitespace email shape |
| Provider | app metadata JSON `provider="email"`, `providers=["email"]`; at least one email identity and no other provider |
| Credential | password credential present/nonempty; its value is never returned or persisted by cleanup |
| Established/unusual account | no invitation, successful sign-in, session, soft deletion or ban timestamp (even an expired ban needs review) |
| Application | no matching UUID profile and no case-insensitive conflicting application email |
| Storage | no object matching UUID `owner` or textual `owner_id` |
| Other dependencies | no non-confirmation one-time tokens and no other direct FK-dependent records |

First/last names and editable user metadata are irrelevant. Supported direct Supabase
email/password registrations are included. Confirmed accounts are preserved regardless of age or
provisioning failure. Pre-rollout unverified accounts require separate operator reconciliation;
never widen the cutoff automatically. Resending changes neither original age nor eligibility.

The operator supplies the **identical approved UTC instant** used by
`SIP_EMAIL_VERIFICATION_ROLLOUT_AT` in SCRUM-31. PostgreSQL does not read Render environment variables.
No value is inferred from migration/deployment/current time or supplied as a production default.
NULL, invalid/nonfinite and future cutoffs fail closed. Review the actual value privately; no
Render secret retrieval is needed. Do not alter account timestamps to test expiration.

Production preflight/deletion each capture `clock_timestamp()` once. Neither accepts a reference
time or retention override. Exactly 168 elapsed hours is inclusive; `INTERVAL '168 hours'` remains
consistent across DST/timezone changes. The owner-only internal predicate accepts a reference for
deterministic isolated tests; never call it with fabricated production clocks to justify deletion.

## Transaction, concurrency and dependencies

Each invocation accepts batch size 1–100 (default 100). It locks application users and Storage
objects in SHARE mode, selects oldest creation time then UUID with `FOR UPDATE SKIP LOCKED` on
Auth rows, locks existing identity/token rows and rechecks the complete predicate in a separate
READ COMMITTED statement before conditional DELETE. The production entry rejects stronger
isolation levels rather than trusting an old snapshot. Selected/deleted counts come from the
selected UUID array and actual DELETE row count; they can differ if the recheck excludes a row.

SHARE locks briefly block application-profile/Storage writes, including conflicting email changes
and Storage owner updates without FKs. They coexist across cleanup runs. Parent row locks protect
against new FK references and confirmation updates; child row locks protect provider/token-type
changes. A confirmation already holding the parent lock is skipped; a confirmation committed
before locking is preserved by recheck. If deletion wins, subsequent provider confirmation must
fail safely; actual provider race behavior still requires isolated real Auth verification.

Invoke cleanup in a short autocommit transaction as Cron does. Locks remain until the outer
transaction commits; do not hold an interactive transaction open after invoking the function.

The dependency helper inspects **all direct inbound FKs**, not just known application tables.
Only validated, single-column `auth.identities.user_id` and `auth.one_time_tokens.user_id`
CASCADE-to-Auth-ID relationships are allowed to remove records. Signup confirmation tokens are the
only allowed token type. Other FK child rows preserve the candidate, including MFA, passkeys,
OAuth, SCIM and unknown application data regardless of NO ACTION/CASCADE/SET NULL. Unusual
composite/non-ID FKs preserve all candidates. Any unreviewed modifying FK below the two allowed
child tables also preserves candidates. Missing expected managed cascade constraints fail closed.
There is no manually forced dependent deletion and V001's application-profile NO ACTION FK remains.

Unreviewed triggers, rewrite rules, non-FK dependencies and concurrent schema DDL cannot be proven
safe by these checks. The operator must review those against the actual project before activation;
do not run migrations/schema changes concurrently with cleanup. Missing schema/permissions and
unexpected database/FK/trigger failures roll back the **entire batch** and raise a fixed sanitized
error, so Cron records failure. A persistent blocker requires operator investigation, never wider
deletion. No credential/token/OTP/raw Auth record is logged by these functions. Restrict database
and Cron logs to authorized operators; do not enable verbose parameter/body logging.

At hourly frequency, ordinary deletion occurs on the next successful run after eligibility, usually
within about one additional hour. The limit is 100 per run (nominal 2,400/day); backlog, skipped
locks, outages or errors can extend delay. This does not guarantee deletion at the exact instant.
Review latency/volume before activation; strict instant expiration needs a separately reviewed
scheduling decision. Results describe this invocation, not proof of scheduler reliability.

## Provider assumptions and verification limits

Reviewed current [user management](https://supabase.com/docs/guides/auth/managing-user-data),
[Cron quickstart](https://supabase.com/docs/guides/cron/quickstart),
[changelog](https://supabase.com/changelog) and public
[Auth source snapshot](https://github.com/supabase/auth/tree/0725a1d90cd9fbbb2a26f3baf18afd400a436f66).
Signup source sets provider/providers; the user model records credential presence and timestamps;
confirmation updates the user inside the verification transaction and clears one-time tokens.
Managed migrations define generated `confirmed_at=least(email_confirmed_at,phone_confirmed_at)`,
identity/session/token cascades, and additional provider-specific dependent tables.

These sources are **not proof of the hosted project's installed version**. All referenced managed
columns/types, metadata/default semantics, cascade constraints, triggers, effective privileges and
unexposed-schema configuration require operator verification. Supabase guarantees the Auth primary
key, but other managed schema details can change. Do not modify managed tables/indexes/constraints.

The dedicated [fixture](src/test/resources/unverified-account-cleanup-bootstrap.sql) models only
the fields and constraints used by this feature, not a full Supabase installation. Its Auth/Storage
tables and roles must never be applied to hosted Supabase. Local PostgreSQL tests cannot establish
real OTP invalidation, email reuse, provider confirmation/deletion races, Cron execution privileges
or both application verification journeys against real Auth. Deleting a user does not necessarily
invalidate an already-issued JWT; the predicate excludes sessions/sign-in evidence, and this ticket
adds no general JWT/session revocation system.

The repository's historical development-decision register and Iteration Plan PDF are unavailable
locally; existing references to the register remain unresolved. This authorized SCRUM-30 plan and
current contracts supply the bounded requirements. Historical SCRUM-31 implementation reports
describe older confirmation-only behavior; the current contract/code includes inline login.

## Manual hosted deployment — developer only, after PR review

No hosted connection, account mutation, migration or scheduler activation is part of local work.
Preserve all existing team accounts/data even though the shared project is an MVP. Do not create a
second hosted project. Verify actual backup/recovery capability rather than assuming PITR exists.

1. Confirm SCRUM-31 is deployed, Confirm email and SMTP/OTP work, and obtain/review the real approved
   UTC rollout timestamp. Verify the same value will be supplied here.
2. Review V001–V012 application history and V013 availability. Review the complete SQL and actual
   managed schema/dependency graph/triggers, including nested cascade behavior. Stop on drift.
3. Confirm the intended maintenance role can read Auth users/identities/sessions/one-time tokens,
   Storage objects, application users and all inbound-FK child tables, lock required rows/tables,
   and delete Auth users. The managed `postgres` role is not assumed to be an unrestricted superuser.
   Do not grant new broad Auth privileges. If unavailable, activation is blocked pending review.
4. In the existing project's SQL Editor as that reviewed role, manually apply **only the complete
   V013 script once**. Do not rerun old migrations or run test fixture SQL. Installation must create
   only the private schema/five functions, preserve all accounts/data and create no job.
5. Review read-only queries below and preflight results. Confirm zero is acceptable. Review any
   unexpected candidate privately; do not print emails or credentials into shared reports.
6. Preserve the existing confirmed SCRUM-31 test account. Using the deployed SOW application,
   register a separately controlled pending account, record its UUID/original creation time privately
   and confirm it has no application profile and is currently excluded. Optionally confirm another
   account through standalone verification without login; that confirmed Auth-only account must also
   be excluded. Never alter timestamps or retention to accelerate testing.
7. Enable the separately reviewed job only with explicit team authorization after test results,
   provider-specific limitations, cutoff, preflight and effective role privileges are accepted.

### Read-only schema and privilege review

```sql
SELECT current_database(), current_user, to_regnamespace('sip_maintenance');
SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE (table_schema='auth' AND table_name IN ('users','identities','sessions','one_time_tokens'))
   OR (table_schema='storage' AND table_name='objects')
ORDER BY table_schema, table_name, ordinal_position;

SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent,
       pg_get_constraintdef(c.oid) AS definition, c.convalidated
FROM pg_constraint c WHERE c.contype='f'
AND c.confrelid IN ('auth.users'::regclass,'auth.identities'::regclass,'auth.one_time_tokens'::regclass)
ORDER BY 2,1;
SELECT tgrelid::regclass, tgname, pg_get_triggerdef(oid)
FROM pg_trigger WHERE NOT tgisinternal
AND tgrelid IN ('auth.users'::regclass,'auth.identities'::regclass,'auth.one_time_tokens'::regclass);
SELECT schemaname, tablename, rulename, definition FROM pg_rules
WHERE schemaname='auth' AND tablename IN ('users','identities','one_time_tokens');

SELECT n.nspname, n.nspacl, p.oid::regprocedure, p.proowner::regrole,
       p.prosecdef, p.proconfig, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='sip_maintenance';
SELECT r, has_schema_privilege(r,'sip_maintenance','USAGE') AS schema_access,
       has_function_privilege(r,'sip_maintenance.cleanup_unverified_accounts(timestamptz,integer)','EXECUTE') AS execute
FROM unnest(ARRAY['anon','authenticated']) r;
-- Both browser-role columns must be false; inspect membership/default ACLs as well.
SELECT relation, row_security_active(relation::regclass) AS filtering,
       has_table_privilege(current_user,relation,'SELECT') AS can_read
FROM unnest(ARRAY['auth.users','auth.identities','auth.sessions','auth.one_time_tokens',
                  'public.users','storage.objects']) relation;
SELECT has_table_privilege(current_user,'auth.users','DELETE') AS can_delete,
       has_table_privilege(current_user,'auth.users','UPDATE') AS can_lock_users;
```

Do not mistake an empty information_schema result for a compatible schema. Check the exact required
columns against V013, including ownership fields and enum/type behavior. Filtering must not conceal
protected data. Review additional discovered dependent relations and effective role memberships.
Check Dashboard Data API exposed schemas: `sip_maintenance` must be absent.

### Read-only preflight

Replace the conspicuous placeholder with the reviewed UTC timestamp; leaving it unchanged fails.

```sql
SELECT * FROM sip_maintenance.preflight_unverified_cleanup(
  'REPLACE_WITH_APPROVED_SCRUM31_UTC_TIMESTAMP'::timestamptz
);
```

This returns only reference time and eligible count and works in a READ ONLY transaction. Zero is
valid. For an authorized controlled test account, the optional owner-only diagnostic below returns
only its eligibility, never Auth records or token/credential values:

```sql
SELECT EXISTS (
  SELECT 1 FROM sip_maintenance.eligible_unverified_ids(
    'REPLACE_WITH_APPROVED_SCRUM31_UTC_TIMESTAMP'::timestamptz, clock_timestamp())
  WHERE id='REPLACE_WITH_AUTHORIZED_TEST_ACCOUNT_UUID'::uuid
) AS eligible;
```

### Separately authorized Cron activation

Verify extension availability and intended execution role first. This document does not install
pg_cron; if absent, use the separately approved Supabase Cron installation procedure.

```sql
SELECT extname, extversion FROM pg_extension WHERE extname='pg_cron';
SELECT current_user;
SELECT jobid, jobname, schedule, username, active FROM cron.job
WHERE jobname='sip-unverified-account-cleanup';
```

Run preflight and review it before this separate activation block. Execute as the same reviewed
maintenance owner. Check all relevant job owners for duplicates; Cron visibility is role-scoped.
The block refuses to overwrite an existing visible named job. Changing the cutoff later requires
fresh review; it must not reset on deployments.

```sql
DO $activation$
DECLARE
  approved_cutoff timestamptz := 'REPLACE_WITH_APPROVED_SCRUM31_UTC_TIMESTAMP'::timestamptz;
BEGIN
  PERFORM sip_maintenance.validate_cleanup_inputs(approved_cutoff,clock_timestamp(),100);
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname='sip-unverified-account-cleanup') THEN
    RAISE EXCEPTION 'Review existing cleanup job; do not create or overwrite a duplicate';
  END IF;
  PERFORM cron.schedule('sip-unverified-account-cleanup','0 * * * *',
    format('SET lock_timeout = %L; SET statement_timeout = %L; SELECT * FROM sip_maintenance.cleanup_unverified_accounts(%L::timestamptz,100);',
           '5s','30s',approved_cutoff));
END $activation$;
```

These proposed per-job timeouts bound write blocking; timeouts are observable failures and roll back
the batch. Review them against actual workload. `cron.schedule` runs under the scheduling role;
verify `cron.job.username` and actual effective runtime access, not just successful object creation.
Verify exactly one intended job. The Cron role needs the existing maintenance privileges; no
Render variable, service key or new backend credential is added.

### Operation and hosted acceptance

```sql
SELECT jobid, jobname, schedule, username, active FROM cron.job
WHERE jobname='sip-unverified-account-cleanup';
SELECT d.jobid,d.runid,d.status,d.return_message,d.start_time,d.end_time
FROM cron.job_run_details d JOIN cron.job j USING(jobid)
WHERE j.jobname='sip-unverified-account-cleanup'
ORDER BY d.start_time DESC LIMIT 20;
```

Inspect the configured command privately to verify the exact cutoff/function/timeouts. Cron records
execution status, not necessarily the function's returned aggregate row; do not infer deletion
counts from a `SELECT 1` completion message. Compare authorized preflights and controlled test
account existence. A separately authorized manual invocation can return actual selected/deleted
counts using `SELECT * FROM sip_maintenance.cleanup_unverified_accounts(approved_cutoff,100)`;
**that is destructive**, unlike preflight, and was not executed on hosted Supabase by this work.

An initial successful zero-deletion run is valid. Verify young/confirmed accounts and application
data survive. Monitor failed runs, long duration, increasing preflight counts and recurring lock
timeouts. Pause and investigate persistent dependency/schema/privilege failures. Do not drop child
records, widen eligibility or disable constraints to clear a backlog. Protect logs and monitor
history retention under the team's existing operational policy.

At a controlled pending account's natural seven-day expiry, verify eligibility, next successful
deletion, unchanged application data and preservation of confirmed accounts. Verify the old OTP
fails and the email can register again. Record actual outcomes. Until that is observed, distinguish
implementation completeness, deployment readiness, scheduled execution and observed live deletion.

### Disablement and rollback

Only target this feature's job; keep unrelated jobs and the pg_cron extension intact.

```sql
SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job
  WHERE jobname='sip-unverified-account-cleanup'), active := false);
-- Alternatively remove only this named job (retain its jobid privately for history lookup):
SELECT cron.unschedule('sip-unverified-account-cleanup');
```

Disablement does not cancel an already-running transaction. Inspect running jobs/locks; use only
an authorized operational intervention if cancellation is needed. Recheck schema, cutoff, job
uniqueness, privileges and preflight before separately authorized reactivation (`active := true`
or the reviewed schedule procedure after unscheduling). Query saved jobid in job_run_details after
unscheduling; its job row no longer exists.

Removing the private functions/schema is a separately reviewed rollback after disabling the job
and checking dependencies; drop the two entry points, then eligible/dependency/validation helpers
and the empty schema with RESTRICT. Do not use DROP CASCADE, rerun historical migrations or alter
Auth confirmation settings. The invoker owner retains its preexisting database privileges; there
are no new table grants to undo. Disabling the job or reverting a PR cannot restore deleted
identities. Never reconstruct passwords, tokens or sessions. Recovery requires an authorized
backup/recovery or fresh registration procedure.

## Local verification and review handoff

Use JDK 21 and Docker, never shared Supabase credentials:

```sh
./mvnw spotless:apply
./mvnw -Ppostgres-it -Dit.test=UnverifiedAccountCleanupIT verify
./mvnw verify
./mvnw -Ppostgres-it verify
```

[UnverifiedAccountCleanupIT](src/test/java/edu/gatech/sip6321/auth/UnverifiedAccountCleanupIT.java)
applies the complete actual application migration chain to disposable PostgreSQL 17. Parameterized
SQL cases cover exclusions, exact microsecond boundaries/rollout/DST, idempotency, bounded order,
privileges, read-only preflight, dependency protection, rollback and independent-connection races.
The full suite verifies compatibility with existing application migrations and backend behavior.
No frontend validation is needed when frontend/shared build files are unchanged.

### Implementation inventory

Work remains uncommitted on
`feature/SCRUM-30-implement-7-day-unverified-account-deletion`; the initial working tree was clean.

| Change | File |
| --- | --- |
| New additive migration; final version V013 | [V013__unverified_account_cleanup.sql](db/migrations/V013__unverified_account_cleanup.sql) |
| New SQL integration tests | [UnverifiedAccountCleanupIT.java](src/test/java/edu/gatech/sip6321/auth/UnverifiedAccountCleanupIT.java) |
| New isolated fixture | [unverified-account-cleanup-bootstrap.sql](src/test/resources/unverified-account-cleanup-bootstrap.sql) |
| New feature contract, operations guide and implementation report | [UNVERIFIED_ACCOUNT_CLEANUP.md](UNVERIFIED_ACCOUNT_CLEANUP.md) |
| Feature documentation link | [README.md](../README.md) |
| SCRUM-30 lifecycle handoff | [EMAIL_VERIFICATION.md](EMAIL_VERIFICATION.md) |

No historical migration, frontend, Spring production code, dependency or build configuration was
modified. No commit, push, PR creation, merge, deployment, shared Supabase connection/write,
Auth/SMTP settings change or real account deletion was performed.

### Plan-to-test coverage

The plan's 40 cases are grouped into 78 executed test invocations rather than 40 duplicated fixtures.

| Plan cases | Test coverage |
| --- | --- |
| 1–4, 9–10, 21–22, 32 | Actual eligible deletion; fixed-clock exact/microsecond age and rollout boundaries; young/new/legacy/null/nonfinite/future timestamps; resend; spring and autumn DST transitions |
| 5–8, 13–18 | Confirmed old/young/Auth-only/legacy, phone confirmation, anonymous, SSO, phone/OAuth/mixed/missing identities, invitation, sign-in/session, metadata, credential and unusual-state exclusions |
| 11–12, 19–20 | STANDARD/OWNER/ADMIN profiles, conflicting application email, both Storage ownership fields, unknown NO ACTION/CASCADE/SET NULL dependents and nested cascades |
| 23–27 | Empty/repeated execution, bounded oldest/UUID order, multiple batches, overlapping uncommitted cleanup with exact deletion counts |
| 28–29 | Independent-connection confirmation, profile creation, Storage ownership and identity-provider races; post-lock recheck can select one and delete zero |
| 30–31 | Second-row trigger/FK failure rolls back the whole batch and child cascades; invalid cutoff/batch; missing managed cascade; stronger isolation rejection |
| 33–35 | Unauthorized roles rejected for every maintenance interface; no new Auth DELETE grants; installer default-ACL removal; RLS-filtered invoker reads fail closed |
| 36–39 | Preflight in a READ ONLY transaction, stable count/deletion agreement, installation preserves a preexisting eligible account, no Cron schema/job installed |
| 40 | Complete V001–V013 migration chain in the new suite and full existing backend/PostgreSQL regressions |

PostgreSQL rejects syntactically invalid timestamps before storage; stored NULL/nonfinite/future
creation times are tested separately. The generated confirmation column in the fixture follows
the reviewed managed expression rather than fabricating independently editable confirmation state.

### Actual verification record — December 1, 2026

Environment: local JDK 21.0.2, Docker Desktop 28.5.1 and disposable `postgres:17-alpine`
Testcontainers. Maven commands use the installed JDK through JAVA_HOME. Surefire and Failsafe
reports were inspected to confirm discovery and actual execution.
One preexisting November 16 CorsConfigurationTest XML report is stale (9 tests); it is excluded
from current totals. The final execution log and 46 current Surefire reports agree on 862;
13 Failsafe reports agree on 243.

| Command from backend | Ordinary tests | PostgreSQL tests | Result |
| --- | --- | --- | --- |
| `./mvnw spotless:apply` | Not applicable | Not applicable | Passed; only the new test class formatted |
| `./mvnw -Ppostgres-it -Dit.test=UnverifiedAccountCleanupIT verify` | 862 | 78 cleanup | BUILD SUCCESS; zero failures/errors/skips |
| `./mvnw verify` | 862 | Not requested | BUILD SUCCESS; zero failures/errors/skips |
| `./mvnw -Ppostgres-it verify` | 862 | 243 total, including 78 cleanup | BUILD SUCCESS; zero failures/errors/skips |

The final full run passed Java formatting and executable packaging. Ordinary tests
cover existing signup, inline/standalone verification, login/provisioning, refresh/logout, profile,
organization, opportunities, registrations, social, follows, interests and hours behavior. These are
local regression results, not a claim about deployed behavior.

An early run caught JDBC read-only rollback misuse in the new test harness. A development full run
executed 241 PostgreSQL cases without test failures but failed formatting while additional DST
tests were being added. The harness and formatting were corrected before final verification.

Frontend checks were not run because no frontend/shared build files changed. No Supabase CLI or
running isolated Supabase stack was found; real Auth/OTP/email reuse, provider concurrency, pg_cron
execution and hosted effective grants remain **unverified**, not passed or silently skipped tests.
The missing historical decision register/Iteration Plan and provider/schema assumptions remain
documented above. Git whitespace checks, separate untracked-file review, local documentation links,
credential-pattern review and changed-file scope are checked before handoff.

Implementation can be reviewed locally. Hosted readiness remains conditional on the actual cutoff,
managed-schema/trigger/role review, backups, manual migration and explicit scheduled activation.
Hourly scheduling latency, 100-account throughput and table-lock contention require operational
review. Scheduled operation and naturally expired live deletion have not been observed.

Suggested PR title: `SCRUM-30: Implement 7-day unverified account cleanup`

Suggested PR description: Add private PostgreSQL eligibility/preflight and bounded transactional
cleanup for unconfirmed email/password registrations aged at least 168 hours after the approved
verification rollout. Preserve confirmed, legacy, established, profiled, Storage-owning and
ambiguous accounts and all unrelated data. Include an additive manual V013, disposable PostgreSQL
eligibility/security/concurrency tests, and a separately authorized hourly Cron deployment,
monitoring and rollback guide. No hosted migration, scheduled activation or real deletion included.
