# SOWCIAL

SOWCIAL helps Atlanta-area volunteers discover local opportunities, connect with nonprofits, and track verified volunteer hours. Nonprofit teams can share their work, recruit volunteers, and review hours submitted to their organization. SOWCIAL was built for Tracy Dansby by Georgia Tech senior design team SIP6321.

[Open SOWCIAL](https://dcb-6321-social-impact-platform.vercel.app/) · [Installation guide](INSTALLATION.md) · [Release notes](RELEASE_NOTES.md) · [Detailed Design Doc V2](Detailed%20Design%20Doc%20V2.pdf)

## Release 1.0

This is the first customer release. The team reports one Vercel deployment with part of the frontend, a Spring Boot backend on Render, and Supabase for the database, authentication, and image storage. The deployed revisions and exact set of working screens are pending confirmation. The feature list below describes the source in this repository.

### Features in the source

| Area | What you can do |
| --- | --- |
| Accounts and profiles | Sign up, verify your email with a code, log in and out, and manage your name, bio, photo, and interests. View member profiles and follow people or organizations. |
| Opportunity discovery | Browse upcoming opportunities, filter by date and interests, sort by relevance to your interests, or search for events, people, and organizations. |
| Registration | RSVP to or cancel an internal event before it starts, open an external registration page, and view your internal registrations in the My Events list or calendar. Authorized organization managers can see their event attendees. |
| Community | Read the personalized community feed, publish personal or authorized organization posts, and add images and interest tags. Like, save, comment on, and share posts by link. Revisit saved posts and profile activity. Authors can edit or delete their posts, and authorized moderators can remove comments. |
| Nonprofit management | Create and edit an organization profile, manage interests and website information, and publish opportunities with optional photos. Owners can assign or remove existing users as organization admins. |
| Volunteer hours | Submit hours for completed events or independent volunteering and check their status in My Hours. Organization owners and admins can approve or decline claims. Profiles show approved totals, with an organization breakdown on the volunteer’s own profile. |

### Fixes made during development

- Signup now requires email confirmation before profile creation and sign-in. Completing the code step during signup can now sign the user in directly.
- Organization management now uses distinct owner and admin permissions so that only owners can change the admin roster.
- Event cards now display photos at consistent sizes, and the frontend resizes large event photos before upload.
- The Docker build now uses the checksum-verified Maven archive. The local Vite proxy also supports requests to a hosted HTTPS backend.

### Known issues and limits

- The hosted frontend is partial. The deployed revisions, working feature list, email delivery, image storage, and applied database migrations still need verification.
- Signup relies on configured email delivery. A confirmation code can be delayed or rate-limited. If a code has been accepted but sign-in does not finish, continue to **Log in**.
- External event registrations are completed with the organizer. They do not appear in My Events, and SOWCIAL does not reconcile attendance. Internal registrations have no capacity limit, waitlist, or check-in workflow.
- Event attendee lists are available to the event’s organization owners and admins. Ordinary registrants cannot see the list.
- Volunteer-hour evidence is a written description. Attachments and changes to a submitted claim or completed review are unavailable.

See the [release notes](RELEASE_NOTES.md) for the release status, fix references, and verification still needed.

## Source and maintenance

The [frontend](frontend/) is a React and TypeScript application. The [backend](backend/) is a Java Spring Boot API backed by PostgreSQL, Supabase Auth, and Supabase Storage. The [architecture](docs/architecture.md), [API reference](docs/api.md), and [data model](docs/data-model.md) describe how the system fits together. Use the [installation guide](INSTALLATION.md) for build, setup, and troubleshooting instructions.
