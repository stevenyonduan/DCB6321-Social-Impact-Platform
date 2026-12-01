# Approved relational data model

Source: [Detailed Design Document](../Detailed%20Design%20Doc.pdf), Figure 4 (p. 11) and Figures 5–17 (pp. 12–18), visually checked against the extracted text. This is a transcription, not SQL or a migration.

## Approved organization-management extension

[V004](../backend/db/migrations/V004__organization_management.sql) adds nullable
`users.organization_role VARCHAR(20)` (OWNER/ADMIN). Both association fields must be null or both
present. A partial unique index allows at most one OWNER per organization, multiple ADMINs remain
valid, and the scalar organization_id preserves one organization per user. API creation/removal
rules preserve an OWNER for supported workflows; privileged direct SQL still requires review.
Global `users.role` is unchanged and does not authorize organization management.

A backend-only `organization_management_audit` table records generated UUID, actor/target/organization
UUID FKs with NO ACTION, action (OWNER_CREATED/ADMIN_ADDED/ADMIN_REMOVED), and creation timestamp.
RLS/revocations protect it; no browser policies or grants are added. Existing FKs/RLS/events remain.
Read [the complete design and explicit legacy reconciliation gate](../backend/ORGANIZATION_MANAGEMENT.md).
The owner confirms V001–V003 are applied; never edit/rerun them. The original DDD transcription below
is historical where superseded by these approved requirements.

## Relationship diagram

The persistent-follows ticket adds [V010](../backend/db/migrations/V010__create_follows.sql),
an explicit extension beyond the original thirteen tables: `user_follows(follower_user_id,
followed_user_id, created_at)` and `organization_follows(follower_user_id, organization_id,
created_at)`. Both UUID pairs form composite primary keys; both timestamps are NOT NULL
TIMESTAMPTZ DEFAULT NOW(). All UUIDs are NOT NULL foreign keys with ON UPDATE/DELETE NO ACTION.
User follows also CHECK that follower and followed differ. Primary keys index outgoing follows;
reverse target/follower indexes cover incoming lookups. RLS is enabled, PUBLIC/anon/authenticated
privileges are revoked, and no browser policies are added. These relationships do not alter
membership, interests, management roles or the original ER diagram. See [follows](../backend/FOLLOWS.md).

[V011](../backend/db/migrations/V011__create_post_interests.sql) adds a backend-only
`post_interests(post_id, interest_id)` junction. Its composite key prevents duplicate tags and
the reverse index supports interest lookups. Deleting a post cascades to its tags. Catalog IDs
remain protected by a foreign key. RLS is enabled and browser roles have no grants.

![SIP relational database ER diagram showing the 13 tables, primary and foreign keys, and relationships](design/assets/relational-database-erd.jpeg)

[Open the full-resolution diagram](design/assets/relational-database-erd.jpeg).

Source: Figure 4, Detailed Design Document p. 11. This original image was extracted directly from the supplied PDF and matches the diagram provided in chat. Blue tables are entity tables; green tables are junction tables. The column definitions below document the types, nullability, defaults and constraints from Figures 5–17. The diagram does not resolve the open constraints or authorization questions recorded in [development decisions](development-decisions.md).


## users

Profile data for all account types. Source: DDD p. 12.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK; matches Supabase auth.users.id |
| email | VARCHAR(255) | No | UNIQUE |
| role | VARCHAR(20) | No | Permitted: STANDARD, ADMIN, ORGANIZATION |
| first_name | VARCHAR(100) | No | — |
| last_name | VARCHAR(100) | No | — |
| bio | TEXT | Yes | — |
| avatar_url | VARCHAR(255) | Yes | Profile image reference |
| organization_id | UUID | Yes | FK organizations(id) |
| created_at | TIMESTAMPTZ | No | Default NOW() |

Organization FK stores the account association; the PDF says ADMIN and ORGANIZATION accounts belong to exactly one organization despite nullable storage. The organization-management extension above resolves the association/management-role invariant for this scope (D02). Auth UUID matching is specified; an explicit FK/deletion strategy to auth.users is not. Email/profile synchronization and public-field exposure require review.

## organizations

The subsequently approved [organization profile ticket](../backend/ORGANIZATIONS.md) implements
these six fields and the deferred users.organization_id foreign key through additive V002.
UUID v4 SQL defaults use PostgreSQL 13+ `gen_random_uuid()` without an extension dependency;
verification and creation timestamps retain database defaults. V001 remains unchanged.

Nonprofit/volunteer organization entity. Source: DDD p. 13.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK; default uuid_generate_v4() |
| name | VARCHAR(255) | No | — |
| description | TEXT | Yes | — |
| website | VARCHAR(255) | Yes | — |
| is_verified | BOOLEAN | No | Default FALSE; authenticity verification |
| created_at | TIMESTAMPTZ | No | Default NOW() |

No unique organization-name constraint is specified. Verification authority remains unresolved; ordinary profile editors must not self-verify.

## interests

Standardized interest/tag lookup. Source: DDD p. 13.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK |
| name | VARCHAR(255) | No | UNIQUE |

Interest creation authority and seed taxonomy are unspecified; do not invent categories.

## user_interests

User interests for recommendations/filtering. Source: DDD p. 13.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| user_id | UUID | No (PK) | PK part; FK users(id) |
| interest_id | UUID | No (PK) | PK part; FK interests(id) |

Composite PK (user_id, interest_id) prevents duplicate user/tag associations.

## organization_interests

Organization categories for recommendations/filtering. Source: DDD p. 14.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| organization_id | UUID | No (PK) | PK part; FK organizations(id) |
| interest_id | UUID | No (PK) | PK part; FK interests(id) |

Composite PK (organization_id, interest_id) prevents duplicate organization/tag associations.

## organization_members

Volunteer membership in organizations/groups. Source: DDD p. 14.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| user_id | UUID | No (PK) | PK part; FK users(id) |
| organization_id | UUID | No (PK) | PK part; FK organizations(id) |
| joined_at | TIMESTAMPTZ | No | Default NOW() |

Composite PK (user_id, organization_id). Membership is separate from users.organization_id and does not establish management authority; admission/leave rules are D11.

## posts

Community-feed text/image posts. Source: DDD p. 15.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK |
| author_id | UUID | No | FK users(id) |
| organization_id | UUID | Yes | FK organizations(id); optional group-page association |
| text_content | TEXT | Yes | Either text or image must be present (application logic) |
| image_url | VARCHAR(255) | Yes | Either text or image must be present (application logic) |
| created_at | TIMESTAMPTZ | No | Default NOW() |
| updated_at | TIMESTAMPTZ | No | Tracks post edits; no default specified |

Both content fields may be populated; the design requires at least one, not exclusive-or. Blank-text semantics are proposed validation. Group-page authorization and edit timestamp behavior need confirmation.

The approved organization-authored posts ticket reuses V006's nullable organization_id: null means
personal visible author; non-null means that organization's visible identity in the authenticated
unified feed. author_id remains the original verified acting member. Current matching OWNER/ADMIN
permissions govern organization edits/deletion, independent of the acting creator. Private/group
membership feeds remain deferred. No organization image column is approved. Additive manual
[V008](../backend/db/migrations/V008__unified_social_feed_index.sql) supplies an unfiltered feed index;
existing foreign keys, RLS and applied migrations remain intact. See [social posts](../backend/SOCIAL_POSTS.md).

## post_interactions

Likes and saves. Source: DDD p. 15.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| user_id | UUID | No (PK) | PK part; FK users(id) |
| post_id | UUID | No (PK) | PK part; FK posts(id) |
| interaction_type | VARCHAR(20) | No (PK) | PK part; permitted LIKE, SAVE |
| created_at | TIMESTAMPTZ | No | Default NOW() |

Composite PK (user_id, post_id, interaction_type) allows a like and a save for the same post, while preventing duplicates of each. Saved items are private (DDD p. 7). No SHARE value exists.

## post_comments

Text-only post responses. Source: DDD p. 16.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK |
| post_id | UUID | No | FK posts(id) |
| author_id | UUID | No | FK users(id) |
| content | TEXT | No | — |
| created_at | TIMESTAMPTZ | No | Default NOW() |

No nested-comment or image-comment column exists. Nonblank content and maximum text size need confirmation.

## events

The global discovery ticket adds manual [V009](../backend/db/migrations/V009__global_opportunities_index.sql),
an `(event_start ASC, id ASC)` index for cross-organization upcoming pagination. Existing event
fields, constraints, organization-scoped index and RLS are preserved. Organizer interest filters
reuse V007 relationships and indexes; no event-interest table is introduced.

Organization-created volunteer opportunities. Source: DDD p. 16.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK |
| organization_id | UUID | No | FK organizations(id) |
| creator_id | UUID | No | FK users(id); tracks creating admin |
| title | VARCHAR(255) | No | — |
| description | TEXT | No | — |
| image_url | VARCHAR(255) | Yes | — |
| event_start | TIMESTAMPTZ | No | — |
| event_end | TIMESTAMPTZ | No | — |
| location | VARCHAR(255) | No | — |
| created_at | TIMESTAMPTZ | No | Default NOW() |

The subsequently approved [opportunity publishing ticket](../backend/OPPORTUNITIES.md) implements
the original ten fields through V003, plus the two newly approved PR #19 extension fields below. For this bounded D02 resolution, creator_id records the
authenticated organization OWNER or ADMIN; global roles alone grant no publishing authority. V003 uses gen_random_uuid()
as the SQL UUID default, database-generated created_at, NO ACTION foreign keys, RLS with browser
privileges revoked, and an organization/start/id index. Nonblank required text and strictly
increasing start/end at microsecond precision are adopted API rules. The newly approved update
requires a strictly future start against an injectable server Clock and lists upcoming events
only using a SQL predicate before pagination; historical events are retained. No capacity, status, event-interest junction or recurrence fields are added.

Newly approved extensions to the DDD for PR #19 (not original Figure 14 fields):

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| registration_type | VARCHAR(20) | No | Default INTERNAL; allowed INTERNAL/EXTERNAL |
| registration_url | TEXT | Yes | Must be null for INTERNAL; non-null/nonblank for EXTERNAL |

`events_registration_type_check` and `events_registration_url_check` enforce valid combinations;
the API additionally validates external HTTP(S) URLs. The owner now confirms V001–V003 are applied;
all three remain immutable. V004 changes organization authority only; event keys/FKs, RLS/browser revocations,
and the organization/start/id index remain unchanged. Opportunity publishing creates no registration
rows; the V005 registration API below handles them.

## event_registrations

The approved internal-registration task supersedes the DDD composite primary key for this table.
[V005](../backend/db/migrations/V005__create_event_registrations.sql) adds a surrogate UUID ID while
retaining unique event/user pairs. See [the complete registration contract and migration procedure](../backend/EVENT_REGISTRATIONS.md).

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No | Primary key, default gen_random_uuid() |
| event_id | UUID | No | FK events(id), ON UPDATE/DELETE NO ACTION |
| user_id | UUID | No | FK users(id), ON UPDATE/DELETE NO ACTION |
| registered_at | TIMESTAMPTZ | No | Default NOW(), PostgreSQL microsecond precision |

UNIQUE(event_id,user_id) prevents concurrent duplicates. Ordered indexes on
(event_id,registered_at,id) and (user_id,registered_at,id) support stable attendee/personal pages.
RLS enabled, no browser policies, all table access revoked from PUBLIC/anon/authenticated.
Cancellation physically removes the caller's row before event start; re-registration is permitted.
Past rows remain. The service permits INTERNAL events only, strictly future against server time;
OWNER and ADMIN retain volunteer eligibility. This resolves D11 for this bounded feature; no
capacity, waitlist, approval, attendance or hours columns. Already-applied V001–V004 remain unchanged.

## logged_hours

Manual hours submitted for organization verification. Source: DDD p. 17, superseded for this
feature by the developer-approved [SCRUM-72 hours extension](../backend/HOURS.md) and additive
[V012](../backend/db/migrations/V012__create_logged_hours.sql). Prior migrations remain unchanged.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK; default gen_random_uuid() |
| volunteer_id | UUID | No | FK users(id) |
| organization_id | UUID | No | FK organizations(id); determines approver organization |
| event_id | UUID | Yes | FK events(id); optional completed event for the organization |
| work_date | DATE | No | Required nonfuture UTC work date, validated by service |
| hours | NUMERIC(5,2) | No | 0.01–24.00; API rejects more than two fractional digits before SQL |
| description | TEXT | No | Trimmed nonblank text evidence; at most 2,000 Unicode code points |
| status | VARCHAR(20) | No | Default PENDING; permitted PENDING, APPROVED, DENIED |
| verified_by | UUID | Yes | FK users(id) |
| submitted_at | TIMESTAMPTZ | No | Server-controlled submission instant |
| updated_at | TIMESTAMPTZ | Yes | Approval/denial timestamp; API decidedAt; NULL pending |

These are approved additions to the original design, resolving D10 for SCRUM-72. PENDING requires
null reviewer/time; APPROVED/DENIED require both, prohibit self-review, and require decision time
at/after submission. Decisions are terminal in the service's locked conditional-update workflow.
Review authority is current persisted organization OWNER/ADMIN. All four FKs use NO ACTION; no
cascade deletion or new retention workflow is introduced. Event/organization and `[start,end)` UTC
date consistency are enforced while holding an event row lock in the submission transaction.
No time-dependent database CHECK or composite event constraint is added. Indexes support private
history, organization/status queue and event/reviewer FK lookups. RLS and browser-role revocations
keep records backend-only. Required work dates/evidence, optional event linkage, hours bounds,
nullable pending decision time, authority, self-review prohibition and terminal decisions extend
the historical DDD; photographic evidence remains deferred. The migration is manual and has not
been applied to live Supabase by this implementation.

## messages

Basic direct messages. Source: DDD p. 18.

| Column | PostgreSQL type | Nullable | Keys, defaults and constraints |
| --- | --- | --- | --- |
| id | UUID | No (PK) | PK |
| sender_id | UUID | No | FK users(id) |
| recipient_id | UUID | No | FK users(id) |
| text_content | TEXT | Yes | Either text or image must be present (application logic) |
| image_url | VARCHAR(255) | Yes | Either text or image must be present (application logic) |
| sent_at | TIMESTAMPTZ | No | Default NOW() |

At least one content type; both allowed. Participant privacy is required; no read-state, thread or attachment table exists. Recipient restrictions and retention are unresolved.

## Validation boundary

Approved application rules: posts/messages require text and/or image; references must identify valid related records; enum values and VARCHAR/NUMERIC bounds must be respected; writes must enforce ownership and organizational authority. **PROPOSED for team review:** trim and reject blank required text, validate email/HTTPS URLs, require positive hours, reject event_end at/before event_start, derive identity fields server-side and control timestamp updates. The design does not establish text limits for TEXT fields, email normalization, row deletion behavior or audit retention. Confirm these before dependent implementation.
