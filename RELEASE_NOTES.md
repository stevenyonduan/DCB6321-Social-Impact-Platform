# SOWCIAL release notes

## 1.0 · First customer release

The team reports one Vercel release containing part of the frontend, with the backend hosted on Render and the data services on Supabase. The inventory below describes source reviewed at commit `b99ca69`. Frontend and backend deployment commits, applied migrations, and the features available at the hosted URL are awaiting confirmation. No release date has been confirmed.

[Open SOWCIAL](https://dcb-6321-social-impact-platform.vercel.app/) · [README](README.md) · [Installation guide](INSTALLATION.md)

### Features

- **Account access and profiles.** Email and password signup, signup confirmation by email code, resend and standalone verification, password sign-in, session refresh, and sign-out. Volunteers can edit their names, bios, photos, and interests and browse signed-in member profiles. Follow controls cover people and organizations. [Email verification](backend/EMAIL_VERIFICATION.md) · [Profiles](backend/PROFILE.md) · [Following](backend/FOLLOWS.md)
- **Discovery and registration.** Upcoming opportunity listings support date and interest filters and personalized ordering. Search offers a preview and dedicated results for opportunities, organizations, and people. Volunteers can register or cancel before an internal event starts and open external registration links. My Events shows internal registrations in list and calendar views with past and upcoming entries. [Opportunities](backend/OPPORTUNITIES.md) · [Registrations](backend/EVENT_REGISTRATIONS.md) · [Search](backend/SEARCH.md)
- **Community.** Members can browse a personalized feed, filter by interests and author or follow status, and publish personal or authorized organization posts with images and interest tags. Members can like, save, comment, and share a post link. Authors can edit or delete posts, and authorized moderators can remove comments. The profile links to saved posts and recent activity. [Community posts](backend/SOCIAL_POSTS.md)
- **Organization management.** A signed-in member can create an organization. Its owners and admins can manage its profile and interests, publish future opportunities with internal or external registration and optional photos, and view attendee lists for their internal events. Only organization owners can add or remove an admin. [Organization management](backend/ORGANIZATION_MANAGEMENT.md) · [Opportunities](backend/OPPORTUNITIES.md)
- **Volunteer hours.** Volunteers can submit standalone hours or log time against a completed opportunity and track the decision in My Hours. The organization’s owners and admins can review claims. Approved hours contribute to volunteer and nonprofit profile totals. A volunteer’s own profile shows a breakdown by organization. [Volunteer hours](backend/HOURS.md)
- **Operations.** The source contains manual migrations, a Vercel build configuration, a Render-compatible backend Dockerfile, and automated verification for the frontend and backend. The repository includes an operator-only migration for cleaning up eligible unverified signups after seven days. The migration installs the maintenance functions, and activation requires a separately configured scheduled job. Hosted activation has not been confirmed. [GitHub Actions workflow](.github/workflows/verify.yml) · [Account cleanup](backend/UNVERIFIED_ACCOUNT_CLEANUP.md)

### Bugs fixed during development

| Issue | Resolution in source |
| --- | --- |
| Signup could automatically confirm accounts before verifying mailbox ownership. | The signup flow now waits for a code. Eligible application profiles are created at verification or subsequent authenticated sign-in. [PR #58](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform/pull/58) |
| In-flow email verification could send a new user back to the login form. | The signup code flow now attempts to sign the user in directly and offers password login if the session cannot be established. [PR #66](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform/pull/66) |
| Earlier organization authorization relied on a platform role that did not distinguish organization owners from admins. | Organization permissions are tied to the member’s organization. Only its owner can add and remove admins. [PR #24](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform/pull/24) |
| Event photos could exceed the upload limit or make opportunity cards appear uneven. | The frontend resizes oversized JPEG or PNG images before upload and displays card photos consistently. [PR #44](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform/pull/44) |
| The backend Docker build could download a Maven archive that did not match the pinned checksum. | The Docker build now includes the tool the Maven wrapper needs to unpack the pinned ZIP archive. [PR #6](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform/pull/6) |
| The local frontend proxy could forward the local browser origin to a deployed API and cause a CORS failure. | Vite now supports a configured HTTPS backend and handles local development proxy requests appropriately. [PR #34](https://github.com/stevenyonduan/DCB6321-Social-Impact-Platform/pull/34) |

### Known issues and missing functionality

| Area | Customer impact |
| --- | --- |
| Partial hosted frontend | Features in this document may be absent from the current Vercel build. Identify the live features by testing the deployed application against the Render API and Supabase project. |
| Signup email and account setup | Delivery depends on the Supabase confirmation template, SMTP sender, and rate limits. Resend after the cooldown if needed. If the code was accepted but sign-in did not finish, use password login. An account confirmed before the configured rollout cutoff without an application profile may need operator reconciliation. [Email verification](backend/EMAIL_VERIFICATION.md) |
| External registration and attendance | Users complete external registrations with the organizer. SOWCIAL tracks internal registrations and has no external registration reconciliation, capacity, waitlist, or attendance check-in. [Event registrations](backend/EVENT_REGISTRATIONS.md) |
| Volunteer access to attendee lists | The event-details walkthrough shows an attendee action. The implementation limits this action to the event organization’s owners and admins. [Attendee access](backend/EVENT_REGISTRATIONS.md) |
| Volunteer-hour evidence and decisions | Evidence is entered as text. File attachments, claim editing or withdrawal, and reversal of a completed review are unavailable. [Hours rules](backend/HOURS.md) |
| Image uploads | Avatar, event, and post photos depend on operator-configured Supabase Storage. Text-only posts and events without uploaded photos can still be published when storage is disabled. [Storage setup](INSTALLATION.md#supabase-storage) |
| New production installation | A fresh Supabase installation and the current hosted feature set have yet to be verified end to end. Record applied migrations and check representative user and organization workflows before sign-off. [Hosted verification](INSTALLATION.md#verify-the-hosted-installation) |

Supabase Auth manages passwords. The application database contains account profiles and does not store plaintext passwords. This is the behavior to preserve when maintaining the design and installation. [Security reference](docs/security.md#authentication-and-password-correction)
