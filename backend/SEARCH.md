# Free-text search — SCRUM-67

Backend-only search for authenticated, provisioned application members. Organization membership
and OWNER/ADMIN privileges are not required. SCRUM-68 owns the frontend search bar and results UI.

## API contract

| Method | Path | Item contract |
| --- | --- | --- |
| GET | `/api/search/people` | Existing `MemberProfileResponse` |
| GET | `/api/search/organizations` | Existing `OrganizationResponse` |
| GET | `/api/search/opportunities` | Existing `OpportunityCard` |

Send one `Authorization: Bearer <access-token>` header. Existing Supabase verification and
application-account lookup run once per valid operation; search never provisions accounts.
All endpoint responses use `Cache-Control: no-store`; 401 includes `WWW-Authenticate: Bearer`.
HEAD follows the existing Spring GET convention. Unsupported methods return 405.
Existing API CORS configuration continues to apply.

| Parameter | Required | Default | Validation |
| --- | --- | --- | --- |
| `q` | Yes | None | Nonblank after normalization; at most 200 Unicode code points |
| `page` | No | 0 | Decimal integer, 0–10000 |
| `size` | No | 20 | Decimal integer, 1–100 |

Duplicate `q`, `page`, or `size` values are invalid, even if equal. Blank, malformed and overflowing
pagination values are invalid. Search input is plain text, not SQL, a regex, wildcard syntax or
an executable text-search expression. `%` and `_` are literal substring characters.

Raw input is capped at 4096 UTF-16 code units before normalization to bound processing. Leading
and trailing whitespace is removed, internal runs collapse to one ASCII space, then case is
normalized using Java `Locale.ROOT`. The 200-code-point limit applies after case normalization.
Unpaired surrogates and non-whitespace ISO controls (including NUL and DEL) are rejected.
Whitespace is the explicit Unicode White_Space set: U+0009–000D, U+0020, U+0085, U+00A0, U+1680,
U+2000–200A, U+2028–2029, U+202F, U+205F and U+3000. PostgreSQL uses the identical set for stored
primary fields, collapses spaces and applies `lower`. Database Unicode case behavior follows
its configured collation; accent folding, transliteration, fuzzy matching and Unicode canonical
normalization are not added.

Examples:

```http
GET /api/search/people?q=john%20smith
GET /api/search/organizations?q=food%20access&page=0&size=20
GET /api/search/opportunities?q=park%20cleanup&page=0&size=20
```

Every success is `{items,page,size,hasNext}`. There are no totals, scores, vectors or private
matching signals. No matches, or a page beyond the last result, returns 200:

```json
{"items":[],"page":0,"size":20,"hasNext":false}
```

An example people result:

```json
{
  "items":[
    {"id":"00000000-0000-0000-0000-000000000001","firstName":"John","lastName":"Smith","bio":null,"avatarUrl":null}
  ],
  "page":0,
  "size":20,
  "hasNext":false
}
```

### Result fields and privacy

- People: `id`, `firstName`, `lastName`, nullable `bio`, nullable `avatarUrl`.
- Organizations: `id`, `name`, nullable `description`, nullable `website`, `isVerified`, `createdAt`.
- Opportunities: `id`, `organizationId`, `organizationName`, `title`, `description`, nullable
  `imageUrl`, `eventStart`, `eventEnd`, `location`, `registrationType`, nullable `registrationUrl`.

UUIDs, ISO-8601 timestamps, nulls and INTERNAL/EXTERNAL values reuse the existing response DTOs.
Private avatar and opportunity image references remain references; retrieve bytes through the
existing authenticated image APIs, not public or signed Storage URLs.

Example organization item:

```json
{"id":"00000000-0000-0000-0000-000000000002","name":"Food Access","description":null,"website":null,"isVerified":false,"createdAt":"2026-11-01T12:00:00Z"}
```

Example opportunity item:

```json
{"id":"00000000-0000-0000-0000-000000000003","organizationId":"00000000-0000-0000-0000-000000000002","organizationName":"Food Access","title":"Park Cleanup","description":"Help clean the park.","imageUrl":null,"eventStart":"2027-01-15T12:00:00Z","eventEnd":"2027-01-15T14:00:00Z","location":"Atlanta","registrationType":"INTERNAL","registrationUrl":null}
```

People matching uses first name, last name, constructed full name and approved bio only.
All provisioned members, including managers and the caller, are eligible. Auth-only signup
identities are absent. Email, roles, organization association, personal interest selections,
saved posts, messages and volunteering history cannot influence matching or ranking.

Organizations match name, description and their assigned catalog interest labels.
Unverified organizations remain eligible under existing authenticated organization visibility.
Opportunities match title, description and the organizing organization's interests; they are
global across organizations. Venue, organizer name, registration URLs and creator data are
not searchable. Event starts must be strictly greater than the injected server Clock instant
floored to microseconds. Already-started events and exact-cutoff starts are excluded.

## Ranking and pagination

SQL applies eligibility and matching before ordering and pagination:

1. Exact normalized primary-field matches. For people, first, last or full name qualifies.
2. Literal substring matches in those primary fields.
3. Full-text-only matches in approved secondary fields.

Tier 3 uses explicit English `to_tsvector`, `plainto_tsquery` and descending `ts_rank_cd`.
Descriptions and organizer interest labels form the secondary document. Nullable content becomes
empty text. Repeated descriptive terms cannot outrank a primary match. Primary matches do not
require FTS success, preserving punctuation and stop-word-only names/titles.

Otherwise tied people sort by normalized full name; organizations by normalized name;
opportunities by start time. UUID ascending breaks final ties. For `park cleanup`, `Park Cleanup`
precedes `Saturday Park Cleanup`, which precedes description-only matches.

Each request executes only the selected search query, using `JdbcClient`, bound parameters,
one deduplicating organizer-interest aggregate and joined organizer names. SQL fetches at most
`size+1` rows; a Slice reports `hasNext`, returning at most `size`. No total-count or per-result
lookups occur. Ranking covers all eligible matches before LIMIT/OFFSET.
Ordering is deterministic for an unchanged dataset and cutoff. Writes or advancing time can shift
offset pages between requests.

## Errors

Errors use fixed `{code,message}` JSON without SQL, exception details or search input.

| HTTP | Code |
| --- | --- |
| 400 | `INVALID_REQUEST` |
| 401 | `UNAUTHORIZED` |
| 405 | `METHOD_NOT_ALLOWED` |
| 429 | Existing `AUTH_RATE_LIMITED` |
| 502 | Existing `AUTH_RESPONSE_INVALID` |
| 503 | Existing `ACCOUNT_PROVISIONING_REQUIRED`, `ACCOUNT_UNAVAILABLE`, `AUTH_UNAVAILABLE` |
| 503 | `SEARCH_UNAVAILABLE` for database/transaction failures |
| 500 | `INTERNAL_ERROR` |

Existing ProfileFailure statuses/messages pass through unchanged. Search validation uses
`Supply a valid search query and pagination parameters.` Invalid parameters are checked before
the search service; no repository search occurs when authentication fails.

## Database prerequisites and limitations

No new migration, index, extension, configuration, grant, RLS policy, SMTP change or Storage bucket
is required. Existing `public.users`, `public.organizations`, `public.events`, `public.interests`
and `public.organization_interests` supply all search data. Existing migrations through V011
are preserved; tests apply the real migration chain to disposable PostgreSQL 17.

Before any separately authorized development-project smoke test, have the developer confirm the
required migrations and actual columns, backend SELECT access, working verified-member reads and
controlled test data. Migration files alone do not prove the deployed schema matches.
Do not initialize schemas automatically or run these checks against production.

Query-time normalization and text vectors may scan/sort many eligible records; high offsets
also cost more. No production-scale latency claim is made. If measurements demonstrate a
material issue, propose an additive indexing migration separately for review. Do not install
pg_trgm or speculate about schema changes. Recommendation personalization remains separate.
No new query, token or profile logging is introduced. Keep application and proxy request/bind
diagnostics disabled or redact query strings and Authorization; do not enable access logs that
record searches.

## Manual development verification

After automated tests pass, use an explicitly authorized development project and a fully
provisioned test member. Use the established password login flow to obtain its access token.
Configure `API` (local backend origin) and `TOKEN` privately; do not place tokens in URLs,
source files, screenshots, shared logs or shell history. The default `local` profile remains
database-free; enable the existing database/auth configuration only with authorized development
credentials as described in the [setup](../README.md).

```sh
curl --get "$API/api/search/people" \
  -H "Authorization: Bearer $TOKEN" --data-urlencode "q=john smith"
curl --get "$API/api/search/organizations" \
  -H "Authorization: Bearer $TOKEN" --data-urlencode "q=food access"
curl --get "$API/api/search/opportunities" \
  -H "Authorization: Bearer $TOKEN" --data-urlencode "q=park cleanup" \
  --data-urlencode "page=0" --data-urlencode "size=20"
```

Use known controlled records to verify names, descriptions, organizer interests, exact/partial
ranking, uppercase and extra whitespace, size-one pagination, and missing-result 200 responses.
Check blank queries and size zero return 400, absent credentials return 401, and private fields
are absent. Confirm existing profile, organization and opportunity flows still work.
Do not modify unrelated team data.

## SCRUM-68 handoff

Select the endpoint for the active results tab; send `q`, `page`, `size` with the existing Bearer
session. Reset page to zero on query/tab changes; continue while `hasNext`; show an empty state
when `items` is empty and handle session expiry/validation errors. Open existing entity views
using returned UUIDs and reuse authenticated image loading. Coordinate these contracts with
the SCRUM-68 developer before integration. No frontend changes or external messages are included.

## Automated verification

Final runs on November 30, 2026 used Java 21.0.2, the repository Maven wrapper and local Docker:

| Command from backend | Result |
| --- | --- |
| `./mvnw -Ppostgres-it -Dtest=SearchQueryTest,SearchServiceTest,SearchControllerTest -Dit.test=SearchPersistenceIT verify` | 45 focused unit/controller tests and 14 search PostgreSQL tests passed |
| `./mvnw spotless:apply` | Passed; only new search Java files were formatted |
| `./mvnw verify` | 772 tests passed; compilation, packaging and formatting check passed |
| `./mvnw -Ppostgres-it verify` | 772 unit/controller tests and 135 PostgreSQL integration tests passed (907 total); formatting check passed |

All final test runs had zero failures, errors or skips. The full database suite includes search,
profiles, avatars, organizations, opportunities/recommendations, registrations, social features,
follows and interests. Existing authentication/email-verification and database-free local
configuration tests passed in the full unit/controller suite. Editor diagnostics report no
errors in the new search source/tests. Git whitespace checks passed for staged and unstaged
changes; new files were reviewed separately for whitespace, unintended changes and secrets.
Frontend files and existing migrations are unchanged.

The initial focused run exposed test-fixture URI encoding/restubbing issues, which were corrected;
an intermediate full run stopped at formatting after a test was edited during verification.
The final runs above supersede those iterations. No live Supabase smoke test, production-scale
performance benchmark, deployment or frontend integration was performed. There are no known
blocking implementation requirements; the development smoke test and SCRUM-68 coordination
remain developer follow-up work under the authorization boundaries above.

## Implementation inventory

Created production files in the search package:

- [SearchController.java](src/main/java/edu/gatech/sip6321/search/SearchController.java): three typed GET endpoints.
- [SearchService.java](src/main/java/edu/gatech/sip6321/search/SearchService.java): read-only authorization, dispatch and Clock cutoff.
- [SearchRepository.java](src/main/java/edu/gatech/sip6321/search/SearchRepository.java): bound PostgreSQL ranking and Slice queries.
- [SearchQuery.java](src/main/java/edu/gatech/sip6321/search/SearchQuery.java): shared normalization and validation.
- [SearchPage.java](src/main/java/edu/gatech/sip6321/search/SearchPage.java): generic pagination envelope.
- [SearchFailure.java](src/main/java/edu/gatech/sip6321/search/SearchFailure.java): fixed validation failure.
- [SearchExceptionHandler.java](src/main/java/edu/gatech/sip6321/search/SearchExceptionHandler.java): sanitized errors.
- [SearchRequestFilter.java](src/main/java/edu/gatech/sip6321/search/SearchRequestFilter.java): route-scoped no-store and method errors.

Created tests:

- [SearchQueryTest.java](src/test/java/edu/gatech/sip6321/search/SearchQueryTest.java)
- [SearchServiceTest.java](src/test/java/edu/gatech/sip6321/search/SearchServiceTest.java)
- [SearchControllerTest.java](src/test/java/edu/gatech/sip6321/search/SearchControllerTest.java)
- [SearchPersistenceIT.java](src/test/java/edu/gatech/sip6321/search/SearchPersistenceIT.java)

Created this search document. Modified [README](../README.md), [API documentation](../docs/api.md)
and [security documentation](../docs/security.md). No frontend, dependencies, authentication
lifecycle, existing migrations or configuration files changed. The absent historical decision
register was not recreated. Implementation began from remote main commit
`97a4fc1bd7c2abd679ec36f6571215fc22408f5a` on the existing SCRUM-67 feature branch.

### Suggested pull request

Title: **SCRUM-67: Implement free-text search endpoints and relevance ranking**

Description: Add authenticated paginated people, organization and upcoming-opportunity search.
Exact names/titles precede literal partial matches and English PostgreSQL full-text matches in
approved descriptions and organizer interests. Reuse existing provisioned-account authorization,
public response DTOs and private image contracts; exclude private matching signals. Include
normalization, sanitized errors, regression tests, disposable PostgreSQL tests and the SCRUM-68
API handoff. No schema migration or frontend change is required. See the verification record above
for executed commands and results.

No commit, push, pull request, Jira update, deployment or live database operation was performed.
