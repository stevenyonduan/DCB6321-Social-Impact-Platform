# Social Impact Platform — SIP6321

Backend free-text search for people, organizations and upcoming opportunities is documented in
[SCRUM-67 search API and frontend handoff](backend/SEARCH.md).

SCRUM-31 changes signup to email verification before password login and deferred profile creation.
See [email verification](backend/EMAIL_VERIFICATION.md) for current API, mandatory Supabase
confirmation/SMTP configuration, explicit rollout cutoff, accepted configuration limitation,
legacy compatibility, and coordinated rollout/rollback. Earlier signup/login verification records
below describe the historical automatic-confirmation lifecycle. No deployment is authorized.


Georgia Tech DCB6321 Senior Design project for client Tracy Dansby. SIP connects college students and young adults in Atlanta with nonprofits and volunteer opportunities, combining discovery with a volunteering community.

This repository prepares Development Readiness Sections 1–3 and includes the authorized **SOW frontend**: a landing page, backend-connected login/sign-up, and a live community feed with upcoming opportunities from the signed-in account’s linked organization. See [frontend demo instructions](frontend/DEMO.md). The backend now includes an internal [account persistence layer and deployment record](backend/ACCOUNTS.md). The project owner successfully applied V001 in Supabase; `public.users` has nine expected columns, its Supabase Auth UUID foreign key, and RLS enabled by the migration. The earlier profile-ticket verification passed all 269 tests, including 18 isolated PostgreSQL integration tests; see [profile verification](backend/PROFILE.md#verification-record). The [signup endpoint](backend/SIGNUP.md) now returns pending email verification without an application account/session. The [login endpoint](backend/LOGIN.md) preserves existing profiles and provisions eligible confirmed new accounts after password authentication. The authenticated [profile endpoint](backend/PROFILE.md) reads the current application account using a verified Supabase access token. The frontend now calls these endpoints and uses the Supabase browser client for persistent sessions, refresh, and current-session sign-out. Live local signup, login, own-profile loading, session persistence across reload, and logout were verified on November 5, 2026. The Render deployment remains unverified. Section 4 belongs to another teammate.

The backend now supports [organization creation and OWNER/ADMIN management](backend/ORGANIZATION_MANAGEMENT.md).
Everyone remains a volunteer; organization authority depends on the persisted organization association
and separate OWNER/ADMIN role. Both roles can edit their organization and publish future opportunities;
only OWNER can add/remove registered ADMINs. The current profile adds nullable `organizationRole`.
The owner confirms V001–V004 are already applied to Supabase. They are unchanged: never edit/rerun
them. The organization-management preflight and V004 application notes are historical. The new
registration backend requires only additive V005, described below. No live SQL or deployment is performed here.
[Opportunity contracts](backend/OPPORTUNITIES.md) retain INTERNAL/EXTERNAL registration configuration,
future-only publication, upcoming-only paginated lists, and existing validation.
The organization-creation, organization-profile, and opportunity screens subsequently merged into
main are preserved. Their API adapter and edit/publish controls now use the OWNER/ADMIN contract;
new ADMIN-team management screens remain separate work.

## Internal event registration backend

The backend supports upcoming INTERNAL event registration for every registered account, including
organization OWNER/ADMIN. See the [complete API, V005 SQL, operator application procedure and Render
considerations](backend/EVENT_REGISTRATIONS.md) and [curl technical demo](docs/demo-internal-registration-backend.md).
New routes: POST/GET/DELETE `/api/opportunities/{eventId}/registrations/me`, GET
`/api/users/me/registrations`, and OWNER/ADMIN GET
`/api/organizations/me/opportunities/{eventId}/registrations`. Personal and attendee lists are paginated.
Apply **V005 only**, once, after already-applied V001–V004; no automatic migration or live execution.
All routes reuse verified Supabase access tokens and persisted permissions. No frontend changes,
new environment variables, capacity, approval or attendance. Backend checks: `./mvnw verify` and
`./mvnw -Ppostgres-it verify` from backend (JDK 21; running Docker for PostgreSQL tests).

## Approved stack and repository

React + TypeScript; Java + Spring Boot REST/JSON; PostgreSQL on Supabase; Supabase Auth and Storage; Vercel frontend hosting. The project owner reports an existing Render backend deployment. See the [backend configuration template](backend/.env.example) and [account deployment status](backend/ACCOUNTS.md#schema-and-deployment-status). The coding agent has not deployed the account persistence Java change or connected to the live database.

```text
docs/                         Architecture, data, API, security and decision specifications
  design/                     UI responsibilities and user flows
  readiness-report.md         Verification, file inventory and rubric assessment
frontend/                     Vite/React/TypeScript starter, Vitest, ESLint, Prettier
backend/                      Spring Boot starter, Maven wrapper, JDBC config, JUnit, Spotless
.github/workflows/verify.yml  CI checks, no deployment or secrets
AGENTS.md                     Persistent coding-agent workflow
Detailed Design Doc.pdf       Approved design source (19 pages)
Development Readiness Preparation.pdf  Assignment and rubric (6 pages)
```

## Prerequisites

- Node.js 24 and npm (use `.nvmrc` with `nvm use` if installed).
- JDK 21 recommended to match CI; Java compilation targets release 21. Previous local verification used JDK 22.
- Network access to npm and Maven Central for initial dependency downloads. Maven 3.9.16 is pinned by the wrapper; no system Maven install is required. Use `mvnw.cmd` on Windows.

## Run the frontend

Start from the repository root in a terminal:

```sh
cd frontend
npm ci
npm run dev
```

Copy `frontend/.env.example` to the ignored `frontend/.env.local` and supply the same development Supabase URL and publishable key used by the backend. No database credentials belong in this file. Restart Vite after changing it. Landing and account layouts remain available without configuration; real sign-in requires configured services.

Open `http://127.0.0.1:5173`. Signup and login call the backend and use real development accounts. Do not submit made-up credentials expecting a simulated login. Home loads live community posts and upcoming opportunities from the signed-in account’s linked organization. Vite proxies `/api` to the local backend at `http://127.0.0.1:8080`; optional exported `DEV_API_TARGET` changes the proxy destination. `VITE_API_BASE_URL=/api` selects the API prefix. For a deployed backend, configure its full API URL and exact-origin CORS. The production preview has no development proxy; use a working API URL or a separately configured same-origin reverse proxy. `npm run preview` serves the production build locally after `npm run build`.

## Run the backend

Use a separate terminal starting from the repository root:

```sh
cd backend
./mvnw spring-boot:run
```

The default `local` profile binds to loopback port 8080 and disables database auto-configuration. Verify from another terminal:

```sh
curl http://127.0.0.1:8080/api/health
```

Expected: `{"status":"UP"}`. This endpoint checks application availability only. To run the packaged backend after verification: `java -jar backend/target/sip-backend-0.0.1-SNAPSHOT.jar` from the repository root.

## Environment and development database

Copy templates only to ignored local files. Spring Boot **does not automatically read `.env` files**: configure exported variables or your IDE run environment. Vite loads `frontend/.env.local`; VITE_* values are public and frozen into the build. Backend signup/login/profile uses the Supabase URL/publishable key only when explicitly enabled; see [signup setup](backend/SIGNUP.md). The frontend uses public Auth settings to adopt backend-issued sessions and manage their lifecycle; it never accesses application tables directly. Never put a Supabase secret/service-role key or database password in VITE_*.

| Variable | Consumer | Meaning |
| --- | --- | --- |
| VITE_API_BASE_URL | Frontend API client | `/api` locally; approved hosted API URL later |
| VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY | Frontend session lifecycle | Public development project configuration |
| SPRING_PROFILES_ACTIVE | Spring | `local` (offline default), explicit `database`, or Docker's `prod` default (`render` is a compatibility alias) |
| SERVER_ADDRESS / SERVER_PORT | Spring | Local defaults 127.0.0.1 / 8080; `PORT` takes precedence over SERVER_PORT |
| SIP_DB_URL | Spring database profile | Development-only JDBC PostgreSQL URL with TLS |
| SIP_DB_USERNAME / SIP_DB_PASSWORD | Spring database profile | Development database credentials |
| SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY | Backend signup/login/profile | HTTPS project origin and modern publishable key; see [signup setup](backend/SIGNUP.md) |
| SIP_EMAIL_VERIFICATION_ROLLOUT_AT | Backend first confirmed login | Explicit approved UTC instant ending in Z; absent disables missing-profile provisioning |
| SIP_AUTH_ENABLED | Backend signup/login/profile | `false` by default; `true` enables signup/login/profile with a database-capable profile |
| SPRING_DATASOURCE_URL / SPRING_DATASOURCE_USERNAME / SPRING_DATASOURCE_PASSWORD | Backend prod profile | Standard Render database settings; see the [configuration template](backend/.env.example) for required TLS encryption and [account deployment notes](backend/ACCOUNTS.md#manual-migration-procedure) for database access requirements |
| SIP_CORS_ALLOWED_ORIGINS | Backend | Optional comma-separated exact frontend origins for `/api/**`; disabled by default |
| DEV_API_TARGET | Vite config process | Optional dev proxy destination; export before starting Vite |

Database access is opt-in. Obtain a separate **development** Supabase connection string from the team's project settings, choose direct vs session-pooler connectivity for the network, and supply its host, port, username and password. Do not guess the username or use production. Example configuration (replace placeholders in your private shell/IDE configuration):

```sh
export SPRING_PROFILES_ACTIVE=database
export SIP_DB_URL='jdbc:postgresql://YOUR_DEV_HOST:5432/postgres?sslmode=verify-full'
export SIP_DB_USERNAME='YOUR_DEV_DATABASE_USER'
export SIP_DB_PASSWORD='YOUR_DEV_DATABASE_PASSWORD'
```

Then run the backend. `verify-full` verifies certificates/hostname and may require the provider's CA certificate/driver trust setup. Schema initialization is disabled (`spring.sql.init.mode=never`, `spring.jpa.hibernate.ddl-auto=none`). The account entity and manually applied migration are described in [account persistence](backend/ACCOUNTS.md). Starting the backend does not prove connectivity or schema readiness because database access initializes lazily. The project owner reports successful deployed connectivity; no live connection is attempted by the account work. Basic builds/tests require no Supabase account or environment files.

## Verify changes

Frontend, from `frontend/`:

```sh
npm ci
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

`npm run test:watch` supports development; `npm run format` applies Prettier.

Backend, from `backend/`:

```sh
./mvnw verify
```

This compiles, runs the real HTTP health smoke test without database credentials, checks Java formatting and builds the executable JAR. Use `./mvnw spotless:apply` to format and `./mvnw test` for tests alone. Windows: substitute `mvnw.cmd`.

With Docker running, `./mvnw -Ppostgres-it verify` additionally runs the 18 isolated PostgreSQL
integration tests. Local verification on October 30, 2026 passed all 70 backend tests with no
failures, errors, or skips. These tests use a disposable container, never live Supabase. See
[account verification details](backend/ACCOUNTS.md#verified-results).

Repository root:

```sh
git diff --check
```

Review changed documentation links, configuration templates and files for accidental credentials manually. `git diff --check` checks unstaged tracked changes for whitespace problems; it does not inspect untracked files. Use `git diff --cached --check` when reviewing staged changes.

GitHub Actions is configured to run the frontend and backend checks on pushes and pull requests without production credentials. Hosted CI has not been executed from this local session.

## Specifications and limitations

- [Architecture](docs/architecture.md)
- [Complete data model](docs/data-model.md)
- [Database relationship diagram](docs/data-model.md#relationship-diagram)
- [DDD API and interface requirements](docs/api.md)
- [Security and privacy](docs/security.md)
- [UI specification](docs/design/ui-spec.md)
- [SIP6321 low-fidelity Figma prototype](https://www.figma.com/design/nkfx59VlujP8wPBWxXenmF/SIP6321-LowFidelity?node-id=0-1)
- [User flows](docs/design/user-flows.md)
- [Decisions and unresolved questions](docs/development-decisions.md)
- [Agent instructions](AGENTS.md)
- [Readiness report](docs/readiness-report.md)

The low-fidelity Figma prototype is linked above, but its frames/interactions have not yet been inspected. No iteration plan, detailed requirements archive or endpoint contracts were supplied. API contracts and unspecified UI behavior still need definition; security proposals need review. Correct the original design's plaintext-password statement, clarify organization/admin roles and incomplete database constraints, and approve the initial scope before feature implementation. See the decision register and readiness report for evidence and Go/No-Go risks. Team review and understanding, Section 4, credentials and deployment remain separate responsibilities.

## Authenticated profile testing

`GET /api/users/me` returns the verified caller's ten application profile fields with `Cache-Control: no-store`. See [profile contract and error codes](backend/PROFILE.md). With an authorized development backend running, use `SIP_TEST_BASE_URL=http://127.0.0.1:8080 python3 backend/scripts/profile-smoke.py` from the repository root. After a separately approved deployment, substitute the existing Render HTTPS origin. The script prompts for credentials, uses login's access token, and prints only statuses and checks. No new migration or environment variables are needed.

## Organization profile API

Authenticated organization reads, profile editing by OWNER/ADMIN, creation, management-team listing,
and OWNER-only addition/removal are documented in [organization management](backend/ORGANIZATION_MANAGEMENT.md).
This guide includes current contracts, exact V004/preflight SQL, explicit legacy reconciliation,
concurrency/security rules, verification results and manual Supabase/Render rollout steps. The earlier
[organization profile guide](backend/ORGANIZATIONS.md) retains the original ticket's history.

## Volunteer hour claims (SCRUM-72)

The backend supports private hour submission/history and organization OWNER/ADMIN review.
See [hours APIs, approved rules, V012 migration instructions and frontend handoff](backend/HOURS.md).
Standalone claims or completed-event-linked claims require a UTC work date, 0.01–24.00 hours and
text evidence. Self-review is prohibited; approval/denial is terminal. V012 is additive and manual,
requires independent review and must precede serving hours requests. It has not been applied to
live Supabase by this implementation. No frontend/profile changes, deployment or live SQL are included.

## Unverified account cleanup (SCRUM-30)

See [cleanup eligibility, V013, local tests and manual Cron rollout](backend/UNVERIFIED_ACCOUNT_CLEANUP.md).
Private PostgreSQL maintenance expires eligible pending email/password identities after 168 elapsed
hours using the approved SCRUM-31 rollout cutoff. Installation performs no deletion or scheduling;
hosted migration and hourly activation require separate developer review and authorization.
