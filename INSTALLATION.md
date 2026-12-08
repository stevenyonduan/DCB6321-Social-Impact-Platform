# SOWCIAL installation guide

[README](README.md) · [Release notes](RELEASE_NOTES.md)

## Open the hosted app

[Open SOWCIAL](https://dcb-6321-social-impact-platform.vercel.app/). Select **Join SOWCIAL** to create an account, then enter the code sent to your email. Returning users can select **Log in**. Check spam if the code is delayed and use **Resend** after the cooldown. The first Vercel deployment has part of the frontend. The [release notes](RELEASE_NOTES.md) describe which hosted details are pending confirmation.

## Install and run from source

### Prerequisites

| Requirement | When you need it |
| --- | --- |
| A computer running macOS, Windows, or Linux with a current browser and internet access | Local development and initial downloads. The default local servers use ports 5173 and 8080. |
| Git, Node.js 24 with npm, and JDK 21 | Clone the source, run the frontend, and compile the Spring Boot backend. The repository pins Node 24 in `.nvmrc`. [Git](https://git-scm.com/install/) · [Node.js downloads](https://nodejs.org/en/download) · [JDK 21 downloads](https://adoptium.net/temurin/releases/?version=21) |
| A terminal, plus `curl` or `wget` and `unzip` on macOS or Linux | The Maven wrapper uses these for its first download from Maven Central. On Windows use `mvnw.cmd` in place of `./mvnw`. |
| An authorized Supabase development project | Signup, sign-in, persistent app data, and image uploads. The initial local smoke test uses the database-free profile. [Supabase](https://supabase.com/docs/guides/platform) |
| Docker | Optional for the isolated PostgreSQL test suite or a local container build. Render can build the backend image remotely. [Docker installation](https://docs.docker.com/get-docker/) |

### Download the source

Clone the repository, or open **Code → Download ZIP** on GitHub and extract it. Use the revision supplied with the handoff when reproducing a specific deployment. [SOWCIAL repository](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform)

```sh
git clone https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform.git
cd DCB6321-Social-Impact-Platform
```

Keep `frontend/` and `backend/` in the checkout. npm installs React, Vite, and other frontend libraries from `frontend/package-lock.json`. The Maven wrapper downloads Maven and resolves Spring Boot and the other Java dependencies from `backend/pom.xml`. Neither build needs an installer or an external library copied into the source tree.

### Start locally

In one terminal at the repository root, use the database-free Spring Boot profile.

```sh
cd backend
SPRING_PROFILES_ACTIVE=local SIP_AUTH_ENABLED=false ./mvnw spring-boot:run
```

On Windows, set `SPRING_PROFILES_ACTIVE` to `local` and `SIP_AUTH_ENABLED` to `false` in your shell or IDE, then run `mvnw.cmd spring-boot:run`. Open [the backend health endpoint](http://127.0.0.1:8080/api/health) and look for `{"status":"UP"}`.

In a second terminal at the repository root, install and start the web app.

```sh
cd frontend
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:5173). Vite proxies `/api` to `http://127.0.0.1:8080`. This setup starts the UI and health endpoint without connecting to Supabase. Use the next section for real account and data workflows.

### Connect an authorized development database

1. Prepare an authorized development Supabase project using [Supabase setup](#supabase-setup). Use its database connection details, HTTPS project URL, and publishable key.
2. Copy [`frontend/.env.example`](frontend/.env.example) to `frontend/.env.local`. Keep `VITE_API_BASE_URL=/api` for the local development proxy and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Restart Vite after changing them.
3. In the backend process environment, set `SPRING_PROFILES_ACTIVE=database` and supply `SIP_DB_URL`, `SIP_DB_USERNAME`, and `SIP_DB_PASSWORD`. Use the connection details for that project and a TLS JDBC URL. The development template uses `sslmode=verify-full`, which needs a trusted CA and a matching hostname. Spring Boot reads process environment variables and IDE run settings. Copying a `.env` file by itself has no effect. [Backend environment template](backend/.env.example) · [Supabase database connection options](https://supabase.com/docs/guides/database/connecting-to-postgres)
4. Set `SIP_AUTH_ENABLED=true`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY` for the same project. Set `SIP_EMAIL_VERIFICATION_ROLLOUT_AT` to the approved cutoff for that environment as a UTC timestamp ending in `Z`. Supply any image settings in [Supabase Storage](#supabase-storage) and restart Spring Boot. [Email verification requirements](backend/EMAIL_VERIFICATION.md#mandatory-manual-supabase-prerequisites)

### Build distributable files

Run these from the repository root on macOS or Linux. On Windows run the same npm commands in `frontend` and `mvnw.cmd verify` in `backend` with the `local` profile and Auth disabled.

```sh
(cd frontend && npm ci && npm run build)
(cd backend && SPRING_PROFILES_ACTIVE=local SIP_AUTH_ENABLED=false ./mvnw verify)
```

- **Frontend:** `frontend/dist/` contains the static site. Serve that directory with a host that falls back to `index.html` for app routes. For a local build preview, run `npm run preview` from `frontend/`. A production build with a separate backend needs the full HTTPS backend API URL ending in `/api` and matching allowed origin before the build. The Vite preview command does not use the development proxy.
- **Backend:** `backend/target/sip-backend-0.0.1-SNAPSHOT.jar` is the executable. Start it from the repository root with `java -jar backend/target/sip-backend-0.0.1-SNAPSHOT.jar`. It uses the same run settings as the Maven-started app. On Render, the [Dockerfile](backend/Dockerfile) builds the JAR and runs it from `/app/app.jar`.

## Set up or restore hosted services

Use the client’s approved hosting accounts and record the deployment URLs, Git revision for each service, and applied database migration versions. Store database credentials, SMTP credentials, and server-only Storage credentials in the service settings or a private credential store. Vite exposes all `VITE_*` values to browsers.

### Supabase setup

1. Identify the existing Supabase project and the migrations already applied. For an existing installation, verify the database backup and apply only reviewed pending migrations in numeric order. For a new, empty Supabase project, validate the full migration sequence in a separate development project first. Review V001–V012 in the [migration directory](backend/db/migrations/) and apply each required complete script once through the Supabase SQL Editor. The application does not run migrations at startup. Use the repository’s Supabase migrations with the managed Auth schema and roles. The disposable database test fixtures are for tests. [Migration procedure](backend/ACCOUNTS.md#manual-migration-procedure) · [Volunteer hours migration](backend/HOURS.md#manual-migration-and-release-instructions--developer-action-only)
2. Treat V013 separately. It installs private maintenance functions for expiring eligible unverified accounts. Review prerequisites, roles, and backup coverage before applying it. The job runs only after an operator configures the schedule. [Account cleanup rollout](backend/UNVERIFIED_ACCOUNT_CLEANUP.md#manual-hosted-deployment--developer-only-after-pr-review)
3. Enable email/password signups with **Confirm email** on. Set the **Confirm signup** template to include the code token `{{ .Token }}`. Verify the code length and expiry against the app’s supported format, and configure custom SMTP for recipients outside the Supabase team. Coordinate the cutoff and frontend/backend rollout before opening public signup. [Project verification setup](backend/EMAIL_VERIFICATION.md) · [Supabase SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp)
4. Verify that the backend database role can access the required application tables and that browser roles cannot bypass the API. Confirm that both deployments use the same Supabase project’s HTTPS URL and publishable key. [Database permissions](backend/ACCOUNTS.md#render-account-table-access) · [Application security](docs/security.md)

### Supabase Storage

Image uploads are optional. Set `SIP_STORAGE_ENABLED=true` on the backend when the approved Storage configuration is ready. Use the bucket names in the [backend environment template](backend/.env.example) or set the corresponding variables to the existing names.

| Content | Default bucket | Access |
| --- | --- | --- |
| Profile photos | `profile-avatars` | Dedicated private bucket. The API returns images to authorized users. [Avatar contract](docs/api.md#own-profile-photo) |
| Opportunity photos | `event-images` | Dedicated private bucket. The API serves uploaded images to signed-in accounts. [Photo upload contract](backend/OPPORTUNITIES.md#opportunity-photo-uploads) |
| Social post photos | `social-posts` | Verify the configured upload and image-serving policies before enabling. [Post image setup](backend/SOCIAL_POSTS.md#images-and-required-external-setup--d06) |

Use JPEG or PNG uploads with a 5 MiB file limit. The current Storage adapter expects a legacy service-role JWT supplied as the backend-only `SUPABASE_STORAGE_SERVICE_ROLE_KEY`. Keep it separate from the publishable key used for Auth. [Supabase bucket access](https://supabase.com/docs/guides/storage/buckets/fundamentals)

### Render backend

1. Import the repository as a Docker web service. Set the root directory to `backend` and use its [Dockerfile](backend/Dockerfile). Deploy the backend revision selected for the handoff. The image uses the `prod` profile, and Render supplies `PORT`. Use `/api/health` as the health-check path. [Render Docker](https://render.com/docs/docker) · [Render health checks](https://render.com/docs/health-checks)
2. In Render’s environment settings, supply `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, and `SPRING_DATASOURCE_PASSWORD` for the Supabase database. Use the JDBC TLS configuration in the [backend template](backend/.env.example), with certificate and hostname verification where the CA is configured. Supply the Auth and optional Storage settings documented above. [Render database access](backend/ACCOUNTS.md#render-account-table-access)
3. Set `SIP_CORS_ALLOWED_ORIGINS` to the exact Vercel frontend origin, including `https://` and without a trailing slash. Use a comma-separated list if multiple frontend origins are explicitly supported. Confirm the Render service URL for Vercel.

### Vercel frontend

1. Import the repository and choose the frontend revision for the handoff. Set the project root to `frontend`. The [Vercel configuration](frontend/vercel.json) selects Vite, runs `npm run build`, publishes `dist`, and routes deep links to the app entry page. Select Node.js 24. [Vercel Vite setup](https://vercel.com/docs/frameworks/frontend/vite)
2. Set `VITE_API_BASE_URL` to the Render service HTTPS URL ending in `/api`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the same Supabase project used by Render.
3. Build and deploy after changing the Vite variables. Verify the production URL and a direct route such as `/verify-email`. If the production origin changes, update Render’s allowed origin as well.

### Verify the hosted installation

1. Open the Vercel production URL and check the Render `/api/health` response. This confirms the API is up. The following checks exercise Auth, data, and Storage.
2. In an approved test environment or with an approved test account, sign up with an email outside the Supabase team, receive the code, complete verification, and load the profile. Test reload, sign-out, and returning sign-in.
3. Test the workflows planned for handoff with a volunteer and an organization manager. Browse an opportunity, register and cancel, publish an event, and check the hours submission and review flow. Verify an image upload and read if Storage is enabled. Record features missing from the hosted build in the [release notes](RELEASE_NOTES.md).

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| npm rejects the Node version or Maven reports an unsupported release. | Select Node 24 or JDK 21 and run the build from the correct directory. Check `node --version`, `java -version`, and `JAVA_HOME`. |
| The local frontend starts but the API proxy reports a connection error. | Start the backend, check port 8080 and `/api/health`, then confirm the Vite development API prefix is `/api`. Keep any `DEV_API_TARGET` override pointed at the intended development service. |
| Hosted API calls return CORS errors, a 404, or HTML. | Verify that the Vercel API variable ends in `/api` on the Render service URL. Check Render’s exact allowed origin, then redeploy Vercel if you changed its build variables. |
| The confirmation code never arrives or expires. | Check spam, use a fresh code after the resend cooldown, and check the Supabase Auth settings, SMTP sender and credentials, template, expiry, and rate limits. If a code was already accepted, try password login. |
| Health is up, but sign-in, profile loading, or another database-backed action fails. | Verify `SIP_AUTH_ENABLED`, the same Supabase project on both services, the approved cutoff for new profiles, database TLS and grants, and the relevant applied migrations. Check Render and Supabase logs. |
| A photo is rejected or fails to display. | Try JPEG or PNG within 5 MiB and confirm the Storage feature flag, bucket name, access policy, and server-side credentials. |

For repository verification, run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, and `npm run build` from `frontend/` after `npm ci`. Run `./mvnw verify` from `backend/` using the local profile. The optional `./mvnw -Ppostgres-it verify` uses disposable PostgreSQL under Docker. [CI workflow](.github/workflows/verify.yml)
