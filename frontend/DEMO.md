# SOW frontend demo

Use Node 24. From `frontend/`, run `npm ci`, then `npm run dev` and open
<http://127.0.0.1:5173>. Local images, fonts, and icons remain bundled.

## Development setup

Copy `.env.example` to `.env.local` (ignored by Git) and set the development Supabase
project URL and publishable key used by the backend. These are public browser settings.
Never copy backend database credentials or service-role keys into frontend configuration.
Restart Vite after editing settings.

Run the backend with Java 21, the database profile, Auth enabled, and authorized development
settings as described in [backend signup setup](../backend/SIGNUP.md). Its existing users
migration must already be applied. Vite proxies `/api` to `http://127.0.0.1:8080`;
exported `DEV_API_TARGET` can change that destination. For a deployed API, set
`VITE_API_BASE_URL` to its full API prefix and configure backend exact-origin CORS.
`npm run preview` does not provide the Vite development proxy.

Without service configuration you can view the landing/account layouts, but authentication
will not simulate success. Automated tests use mocks and need no environment file.

## Account walkthrough

1. Follow [SCRUM-31 configuration and rollout requirements](../backend/EMAIL_VERIFICATION.md).
   Confirm email must be ON; template/SMTP and approved rollout cutoff must be reviewed.
2. Choose **Join SOW**, enter names/email/password. Pending signup shows verification, clears the
   password, creates no application profile and adopts no session. Accepted does not prove delivery
   or whether the email is registered. Check the inbox/spam folder in the authorized test environment.
3. Enter the code in the single labeled input. Resend has a 60-second UX cooldown and provider limits.
   /verify-email can also be opened on another device or after reload; enter email and code there.
4. A valid code entered during signup signs the user in and opens Home. The standalone verification
   page and the fallback after confirmation offer **Continue to Login**. A frontend deployed before
   the matching backend also uses that fallback.
5. Signup completion and password login use the same session flow and load /api/users/me before
   protected UI. Eligible users provision once and existing accounts keep their data and permissions.
   Passwords and codes stay out of browser storage and URLs.
6. A setup failure after confirmation can be retried by logging in; historical Auth-only accounts
   or invalid metadata need support. Never repeat signup or delete Auth as compensation.

## Content boundary and verification

Home loads real community posts and upcoming opportunities for your linked organization. A new
account without an organization sees an empty opportunities column. Create an organization, publish
an upcoming opportunity from its page, and return to Home to see it. **Take a look** opens the
event details with an in-app RSVP for internal events or a registration link for external events.

Run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, and
`npm run build`. Tests cover API contracts, session restoration, protected navigation,
safe failures, stale responses, refresh events, and logout. Historical account verification is recorded below.

## Verification — November 5, 2026

All required frontend checks passed: `npm ci`, typecheck, lint, format check, 31 tests,
and production build. Backend `./mvnw verify` passed 261 tests, formatting, and packaging.
App tests explicitly isolate the API base so private `.env` values cannot affect them.

With explicit user authorization, one development test account was created through the
current local Spring signup endpoint (HTTP 201 with application account and session).
Browser login loaded its real profile; reload preserved sign-in; logout returned to the
landing page; a direct home visit after logout redirected to login. A wrong password
was rejected, and a subsequent correct login succeeded. Repeating signup for this same
account returned HTTP 409 / SIGNUP_CONFLICT, and a profile read without a token returned
HTTP 401 / UNAUTHORIZED. The account remains in the development project; no automatic
delete or reconciliation was performed. No personal account credentials or tokens are
recorded here. Automatic token refresh is covered by mocked tests, not a timed live test.

The user's private frontend setting targets Render. Render health/preflight/empty-login
probes timed out in this environment, so its availability and CORS are unverified. Browser
smoke testing used a process-only `VITE_API_BASE_URL=/api` override to reach the current
local backend; the private Render setting was preserved. A normal restart without that
override uses the configured Render URL. The local backend fixes still need normal team
review and deployment before they can affect Render. No deployment was performed.
