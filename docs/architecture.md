# Architecture

> **Current SCRUM-31 contract:** [Email verification and deferred provisioning](../backend/EMAIL_VERIFICATION.md)
> supersedes earlier automatic-confirmation signup, immediate signup sessions and read-only login
> descriptions below. Signup returns 202 VERIFICATION_REQUIRED with no profile/session; verification
> and resend use dedicated endpoints. Confirmed eligible users provision on password login.
> Protected requests require authoritative confirmation plus an application profile.
> Existing permissions remain intact. Earlier implementation and verification records are historical.


Authority: [Detailed Design Document](../Detailed%20Design%20Doc.pdf), pp. 5–9, Figure 2 (p. 8), and p. 19. The original static diagram is authoritative. This document transcribes its design; unresolved implementation choices are tracked in [development decisions](development-decisions.md).

## Purpose and scope

SIP6321 connects college students and young adults in Atlanta with nonprofits and volunteer opportunities for client Tracy Dansby. It centralizes discovery and supports a volunteering community. Approved system capabilities include profiles and interests, opportunity search/filtering and RSVP, posts and interactions, recommendations, hours and verification, administrative moderation, and direct messages. These are system scope, not a confirmed MVP or iteration commitment. Following/sharing are mentioned but lack a persistence or behavior contract (D04).

## Stack and responsibilities

| Component | Approved technology | Rationale and responsibility |
| --- | --- | --- |
| Presentation | React + TypeScript | Team familiarity, reusable components and typed interfaces |
| API and business logic | Java + Spring Boot | Team Java experience; REST endpoints and organized business logic |
| Persistence | PostgreSQL on Supabase | Relational entities and junction tables; consistency |
| Authentication | Supabase Auth | Managed identities, sessions and password security |
| Files | Supabase Storage | Images separated from relational records |
| Frontend hosting | Vercel | Simple frontend publication workflow |

## Four layers

1. **Presentation:** React renders profiles, feed, events and other approved views; collects inputs and displays API results. UI permission checks improve usability but cannot authorize operations.
2. **API:** Spring controllers accept HTTPS/JSON, verify identity, validate request shape, call services and map responses/errors. Avoid exposing persistence records directly.
3. **Application/service:** Account and Profile handles identities, profiles and interests; Opportunity and RSVP handles events and registrations; Social Feed handles posts, comments and interactions; Recommendation uses interests/preferences; Volunteer Hours and Verification manages submissions and review. Messaging and moderation must be assigned within this structure by the team (D08).
4. **Data/infrastructure:** PostgreSQL stores the 13 approved tables; Supabase Auth manages login; Storage stores images. Repositories/adapters encapsulate infrastructure access.

The [data model and original relationship diagram](data-model.md#relationship-diagram) document the PostgreSQL entities and relationships from DDD Figure 4.

## Integration boundaries

- The [persistent follows contract](../backend/FOLLOWS.md) resolves the bounded D04 persistence/API
  gap within Account/Profile responsibilities. Backend-only V010 adds member and organization
  junctions; verified accounts can follow/unfollow and read their own outgoing status. It adds no
  membership authority, feed personalization or new logical service area.

- The [organization profile API](../backend/ORGANIZATIONS.md) extends account/profile responsibilities
  with JPA organization persistence and V002. It reuses Supabase-backed ProfileService verification,
  enforces persisted role/association ownership in the service layer, and exposes allowlisted DTOs.
  The approved [organization-management extension](../backend/ORGANIZATION_MANAGEMENT.md) adds public transactional creation and OWNER-only admin management, using a shared service-layer OrganizationAuthorization helper across organization, opportunity and team operations. Global roles are preserved but do not authorize organization management.

- React calls Spring Boot REST endpoints over HTTPS with JSON. [api.md](api.md) records the DDD interface requirements and subsequent authentication/profile contracts; other endpoint contracts remain unspecified. The scaffold health endpoint is documented separately.
- Spring services apply authorization and business rules before using database repositories. The account persistence ticket adds Spring Data JPA and a manually applied, versioned users-table migration; see [account persistence](../backend/ACCOUNTS.md). Browser access must not bypass backend business logic.
- Supabase Auth owns authentication and passwords. The [SCRUM-31 verification lifecycle](../backend/EMAIL_VERIFICATION.md) returns pending signup without an application profile/session, verifies emailed signup OTPs, and provisions eligible confirmed STANDARD accounts only after password login. Existing accounts retain persisted permissions/data. Protected requests require authenticated Supabase user lookup, confirmed nonanonymous identity and an application account. The browser singleton client adopts only login sessions, with existing persistence, refresh and local sign-out. Correct provider confirmation configuration is an explicit operational prerequisite; no schema or service split is added.
- Supabase Storage owns image bytes; approved tables store URL references. JPEG/PNG and type/size validation are approved. Bucket policy, maximum size, private URL strategy and upload route remain pending (D06).
- Production uses HTTPS. Local loopback HTTP is only a development convenience. Vercel deployment and backend deployment are not configured in this readiness task.

The approved [opportunity API](../backend/OPPORTUNITIES.md) adds an opportunity package within
the existing backend: controllers/DTOs, transactional authorization service, and JPA event
persistence. It reuses ProfileService and the existing account/organization models. Manual V003
adds only events; no framework, service split, frontend feature, or automatic migration is added.

## Implementation constraints

Keep business rules in backend services, not React or controllers. Maintain transactional consistency for relationship writes and hours review. Never trust client-supplied roles, authors or verification identities. Use DTOs that expose only authorized fields. Preserve UUIDs, composite keys and the approved tables; resolve schema gaps before migrations. Do not introduce frameworks, platforms, service splitting, realtime transports or algorithms without a documented need and review. No business features or schema migrations are part of this scaffold.
