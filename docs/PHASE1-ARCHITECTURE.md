# ConnectLoop | System design, revision 0.1

**Status:** proposed design, not deployed. Basis: supplied Document.pdf, sections 1–40. ConnectLoop is a working name; primary database and UI choices are proposed decisions. The HTML file is an offline interactive design prototype, not the MERN implementation.

## 1. Scope, roles and acceptance

| Release          | Modules                                                                                                                                              | Exit criteria                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Core MVP         | Auth, profiles, social graph, privacy, text/image posts, chronological feed, comments, reactions, bookmarks, reporting and minimal moderator console | Account ownership, private visibility, block rules, duplicate reactions, access-control and mobile E2E tests pass |
| Engagement       | Explore, hashtags, mentions, recommended feed, notifications, collections                                                                            | Search applies visibility rules; notices deduplicated and filtered at read time                                   |
| Messaging        | Private/group conversations, attachments, receipts, presence, requests                                                                               | Non-members denied over HTTP and sockets; reconnection recovers missed messages                                   |
| Advanced         | Stories, highlights, polls, video posts/reels, creator analytics, calls                                                                              | Expired stories denied; media processing and safety checks; TURN connectivity tested                              |
| Launch hardening | Privacy export/deletion, accessibility, security, ops, backups and policies                                                                          | Actual release checks, restore drill and moderation readiness reviewed                                            |

Roles: guest (permitted public data); registered user (own content and permitted interactions); creator (own analytics); moderator (assigned reports/actions); administrator (roles, configuration, aggregate analytics). No blanket access to private messages. Start with an adult-oriented closed demonstration; age policy, moderation staffing, retention and legal review must be resolved before public launch.

## 2. Technology decisions

- React + TypeScript + Vite, Tailwind/design tokens, React Router, TanStack Query; local UI state unless shared state warrants Zustand.
- Node.js LTS + Express + TypeScript; Zod at trust boundaries; OpenAPI documentation; Socket.IO for authenticated real-time delivery.
- MongoDB + Mongoose as a pragmatic MERN choice for flexible content, document read patterns and development familiarity. PostgreSQL is a credible alternative for graph joins, strict relational constraints and complex reporting. MongoDB relationships use separate bounded documents, unique indexes and transactional updates where needed. Use a replica set for transactions, including local integration tests. No graph DB initially.
- Managed object storage with private objects and short-lived authorized delivery; Cloudinary with authenticated/private delivery or S3-compatible storage. No media binaries in MongoDB.
- Single backend instance initially; Redis only when shared rate limits, distributed presence or queues require it. BullMQ workers for asynchronous processing after that need emerges.
- Same-origin web/API via reverse proxy to simplify cookies and CSRF; HTTPS in production. Email verification and recovery via configurable transactional provider. Local development uses a test mail transport.
- WebRTC for later 1:1 calls; authenticated signaling, STUN/TURN; group calls deferred pending an SFU decision.

## 3. System context and containers

```mermaid
flowchart TB
  U[Users and creators] -->|HTTPS / WSS| EDGE[HTTPS reverse proxy]
  M[Moderators and admins] -->|HTTPS / WSS| EDGE
  EDGE -->|Static assets| WEB[React SPA]
  EDGE -->|REST / Socket.IO| API[Express modular monolith]
  API -->|Validated queries| DB[(MongoDB replica set)]
  API -->|Authorize upload and delivery| MEDIA[(Private object storage)]
  U -->|Signed upload / download| MEDIA
  API -->|Verification and reset| EMAIL[Email provider]
  API -.->|Later: queues and shared state| REDIS[(Redis)]
  REDIS -.->|Later: jobs| WORKER[Media / notification worker]
  WORKER -.-> DB
  WORKER -.-> MEDIA
```

## 4. Backend component architecture

```mermaid
flowchart LR
  HTTP[REST routes] --> MW[Session / CSRF / rate limit / validation]
  WS[Socket gateway] --> AUTH[Socket authentication and validation]
  MW --> APP[Feature services]
  AUTH --> APP
  APP --> POLICY[Shared resource authorization policy]
  APP --> REPO[Repositories / Mongoose models]
  REPO --> DB[(MongoDB)]
  APP --> EVENT[Persisted notifications / outbox when needed]
  EVENT --> WS
  APP --> STORE[Media authorization adapter]
```

Module boundaries: auth, users/profiles, social graph, posts/media, interactions, feed, search, bookmarks, notifications, messaging, stories/reels, moderation, admin, settings. Modules expose services; controllers do not query other modules' internals directly. Authentication, privacy policy and request validation are shared. Socket events invoke the same services as REST.

## 5. Logical data model (MongoDB references)

```mermaid
erDiagram
  USER ||--o{ POST : authors
  USER ||--o{ FOLLOW : initiates
  USER ||--o{ FOLLOW : receives
  USER ||--o{ BLOCK : initiates
  USER ||--o{ BLOCK : receives
  POST ||--o{ MEDIA_ASSET : includes
  POST ||--o{ COMMENT : receives
  USER ||--o{ COMMENT : writes
  POST ||--o{ REACTION : receives
  USER ||--o{ REACTION : creates
  USER ||--o{ BOOKMARK : saves
  POST ||--o{ BOOKMARK : references
  CONVERSATION ||--o{ MEMBER : contains
  USER ||--o{ MEMBER : joins
  CONVERSATION ||--o{ MESSAGE : contains
  USER ||--o{ MESSAGE : sends
  USER ||--o{ NOTIFICATION : receives
  USER ||--o{ REPORT : files
  REPORT ||--o{ MODERATION_ACTION : results_in
  USER ||--o{ STORY : authors
  STORY ||--o{ STORY_VIEW : records
```

| Collection                                | Principal fields and constraints                                                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| users                                     | `_id`, normalized username/email unique, passwordHash, roles, status, profile fields, privacy/settings, timestamps                                                                    |
| sessions                                  | hashed opaque token unique, userId, expiresAt, revokedAt; TTL cleanup; enforce expiry on reads                                                                                        |
| verification_tokens / reset_tokens        | hashed one-use token, userId, expiresAt, usedAt; never log raw token                                                                                                                  |
| follows                                   | followerId, followeeId, status pending/accepted; unique pair; indexes `(followeeId,status)` and `(followerId,status)`                                                                 |
| blocks / mutes                            | actorId, targetId; unique pair; blocks enforced bidirectionally in policy, mutes filter actor's feed                                                                                  |
| posts                                     | authorId, type, text, visibility, status, createdAt, updatedAt; `(authorId,status,createdAt,_id)`; global status/date index                                                           |
| media_assets                              | ownerId, objectKey unique, postId or associated resource, type, status, size; private by default; bounded media count per post                                                        |
| comments                                  | postId, authorId, parentId nullable, body, status, createdAt; `(postId,parentId,createdAt,_id)`                                                                                       |
| reactions                                 | postId, userId, type; unique `(postId,userId)`; separate collection for comment reactions                                                                                             |
| bookmarks                                 | userId, postId, collectionId optional; unique pair; collections separate by owner                                                                                                     |
| conversations                             | type, directPairKey unique sparse for direct chats, createdAt, lastMessageAt                                                                                                          |
| conversation_members                      | conversationId, userId, role, state, lastReadMessageId; unique pair; index by userId                                                                                                  |
| messages                                  | conversationId, senderId, clientMessageId, body, attachment IDs (bounded), createdAt, deletedAt; unique `(conversationId,senderId,clientMessageId)`; `(conversationId,createdAt,_id)` |
| notifications                             | recipientId, actorId, type, target, dedupeKey, readAt, createdAt; unique `(recipientId,dedupeKey)` and recipient/date index                                                           |
| stories / story_views                     | story owner, media, expiresAt, status; separate unique `(storyId,viewerId)` views; highlights stored separately with explicit lifetime                                                |
| hashtags / post_hashtags                  | normalized name unique; unique `(postId,hashtagId)`                                                                                                                                   |
| reports                                   | reporterId, target type/id, category, status, timestamps; restricted visibility                                                                                                       |
| moderation_actions / appeals / audit_logs | actor, reason, target, result, time; access-restricted and append-oriented                                                                                                            |

Do not embed unlimited followers, comments, messages or notifications in user/post documents. Derive counts initially or maintain counters transactionally and reconcile periodically. Use stable cursors from `(createdAt,_id)`, not arbitrary page offsets. Evaluate actual query plans and indexes against test data before claiming scale.

## 6. Critical flows

### Authentication

```mermaid
sequenceDiagram
  actor U as Browser
  participant A as Auth service
  participant D as MongoDB
  U->>A: POST login (credentials + CSRF)
  A->>A: Validate and rate-limit
  A->>D: Read normalized account
  A->>A: Verify password hash and account status
  A->>D: Create session with hashed opaque token
  A-->>U: Set HttpOnly Secure SameSite cookie
  U->>A: Authorized request + cookie
  A->>D: Check active session and account
  A-->>U: Permitted response or 401/403
```

### Feed generation

```mermaid
flowchart TD
  A[Feed request and cursor] --> B[Authenticate and load viewer relationships]
  B --> C[Fetch bounded candidates by indexed author/date]
  C --> D[Apply account privacy, post visibility, blocks, status and mutes]
  D --> E{Feed mode}
  E -->|Following| F[Chronological sort]
  E -->|For you| G[Rank eligible candidates with recency and diversity]
  F --> H[Return bounded page and cursor]
  G --> H
```

For You later: bounded candidate retrieval, stable score/date/id cursor or short-lived snapshot; no private or blocked content can enter recommendation pool. Recheck policy before returning posts. A private account's public-labeled posts are still restricted to approved followers. Only-me overrides all other audiences. Share/repost never expands the source post audience. Mute does not grant or revoke direct resource access.

### Messaging

```mermaid
sequenceDiagram
  actor A as Sender
  participant S as Socket gateway
  participant P as Message service
  participant D as MongoDB
  actor B as Recipient
  A->>S: message.send(clientMessageId, conversationId, body)
  S->>P: Validate session, input and rate limits
  P->>D: Check membership, blocks and message permissions
  P->>D: Idempotent insert and conversation update
  D-->>P: Committed message
  P-->>A: Acknowledge stored message
  P-->>B: Emit to authorized recipients
  B->>S: Receipt / read event
  S->>P: Verify membership and persist receipt
  Note over A,B: Reconnect via cursor-based REST history
```

No E2EE claim. Persist first, emit second; recover missed emissions via history. Membership revocation invalidates room access and recipient eligibility at delivery time. Never accept a client-supplied sender ID as authoritative.

### Media lifecycle

```mermaid
flowchart LR
  A[Request upload] --> B[Validate owner / quota / type]
  B --> C[Short-lived scoped upload authorization]
  C --> D[Upload to quarantine storage]
  D --> E[Verify signature, type, size and scan]
  E -->|Approved| F[Finalize media asset]
  E -->|Rejected| G[Delete or quarantine]
  F --> H[Authorize access on each delivery request]
```

Short-lived signed delivery URLs have a bounded revocation window. Strict immediate revocation requires an authorization proxy or equivalent controls. Never public-cache private content. Cleanup abandoned media, strip unnecessary metadata, and scan attachments.

## 7. API contract outline

Base `/api/v1`; JSON responses, request IDs, structured errors, Zod validation. List endpoints take bounded `limit` and opaque `cursor`. Mutations use session, CSRF and resource authorization; idempotency on sensitive retries.

| Method / route                                             | Policy                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------- |
| POST /auth/register, /login, /logout                       | rate-limited; verified account policy; logout revokes session |
| POST /auth/verify-email, /forgot-password, /reset-password | one-use token; generic recovery response                      |
| GET /users/:username                                       | sanitized permitted profile                                   |
| PATCH /users/me                                            | allowlisted own profile fields                                |
| PUT /follows/:userId                                       | idempotent; pending when private                              |
| DELETE /follows/:userId                                    | relationship owner                                            |
| PATCH /follow-requests/:id                                 | intended recipient only                                       |
| PUT /blocks/:userId                                        | block actor only; revoke relationships as defined             |
| GET /feed?mode=following                                   | viewer policy + cursor                                        |
| POST /posts                                                | verified account; own uploads only                            |
| GET/PATCH/DELETE /posts/:id                                | read policy / owner or authorized moderation action           |
| PUT/DELETE /posts/:id/reaction                             | visible resource, unique reaction                             |
| GET/POST /posts/:id/comments                               | visibility and comment policy                                 |
| PUT/DELETE /bookmarks/:postId                              | owner only                                                    |
| GET /search?q=...                                          | privacy-filtered results                                      |
| GET /notifications                                         | recipient only, target reauthorization                        |
| GET/POST /conversations                                    | membership or permitted new request                           |
| GET/POST /conversations/:id/messages                       | membership; idempotency key                                   |
| POST /media/uploads, /media/:id/complete                   | owner, scoped object, verification                            |
| POST /reports                                              | authenticated, abuse rate limits                              |
| GET /admin/reports; PATCH /admin/reports/:id               | moderator permission; audit action                            |
| GET /health/live; GET /health/ready                        | minimal status, no secrets                                    |

Socket events: `conversation.join`, `message.send`, `message.received`, `message.read`, `typing.set`, `presence.update`, `notification.created`; validate schemas, permission and rate per event. Server controls room memberships and broadcast recipients.

## 8. Frontend UX and routes

Brand: forest green #176B51, mint #DFF3E8, background #F5F6F8, text #19251F, dark #111A17. System sans prototype; production may self-host a licensed font. 8px spacing rhythm, 12–18px radii, accessible focus, icon labels, reduced motion. Three columns desktop, compact navigation at tablet, bottom navigation on mobile. Main routes: `/`, `/login`, `/register`, `/home`, `/explore`, `/u/:username`, `/p/:id`, `/messages/:id?`, `/notifications`, `/bookmarks`, `/settings/*`, `/admin/*`, `/stories`, `/reels`. Additional public policy/help, account recovery and error routes. Profile tabs, media viewers, create modal, confirmation dialogs and retry states. The offline prototype illustrates selected screens only, not the complete route list.

## 9. Repository structure

```text
connectloop/
  client/src/{app,components,features,layouts,pages,styles,lib}/
  server/src/{config,middleware,modules,sockets,jobs,lib}/
  server/src/modules/{auth,users,social,posts,feed,search,media,messages,notifications,moderation,admin}/
  packages/contracts/        # shared validation and API types
  tests/{integration,e2e}/
  docs/{architecture,api,security,operations}/
  scripts/
  .github/workflows/ci.yml
  .env.example
  compose.yaml
  README.md
```

Each backend module contains routes/controller/service/repository/model/schema/policy/tests as warranted. Environment example includes MONGODB_URI, SESSION_SECRET, APP_ORIGIN, EMAIL_PROVIDER keys, MEDIA_STORAGE credentials, optional REDIS_URL, TURN settings; actual secrets stay outside Git.

## 10. Deployment and operations

Start with one same-origin web/API deployment, a managed MongoDB replica set, private object storage/CDN and transactional email. Use Docker locally if desired; CI runs install from lockfile, lint, typecheck, tests and production build. Separate staging and production. Use HTTPS/WSS, readiness checks, graceful shutdown, structured logs without message bodies/secrets, error tracking, alerting on failures and storage quota, automated backups and restore drills. Add replicas only when usage requires; use shared session store, distributed rate limits and Socket.IO Redis adapter before horizontal scaling. WebRTC TURN and video egress are cost drivers. No provider plan or price is assumed verified; use quota limits and provider quotes before launch. No paid service or public deployment without authorization.

## 11. Security and quality gates

- Backend policy applies to direct API, media, search, feed, bookmarks, socket rooms, notifications and reposts. Explicitly test private content, block changes and removed members.
- Argon2id, opaque sessions hashed at rest, Secure HttpOnly SameSite cookies in production, CSRF tokens and Origin checks, Helmet/CSP, strict CORS if cross-origin, NoSQL injection prevention via typed schemas, output escaping, no untrusted HTML, restrictive upload policy, abuse rate limits, audit logs, least privilege.
- Use separate dev/staging/production databases. Seed approximately 50 fictional users, 150 posts, 300 comments, 500 reactions, 150 follows, 20 stories, 10 chats and 100 messages in dev only as requested. Use licensed or original sample assets.
- Unit policy tests, integration tests on Mongo replica set, API tests, real socket client tests, Playwright E2E at 320/375/390/768/1024/1440/1920 widths, accessibility checks, real media integration tests, load testing based on agreed usage targets. Measure Core Web Vitals: LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 at p75 when field data is available. Do not claim production readiness until actual checks pass.
- Public launch requires privacy policies, terms, copyright/report/appeal workflow, retention and account deletion, safety review and jurisdiction-specific legal review. Prototype has none of the actual server-side controls.

## 12. Outstanding decisions

Project name and branding approval; actual GitHub repository; intended age/audience and jurisdiction; deployment budget; media quota and provider credentials; email provider; final feature scope. The first implementation should focus on the secure core before optional video and creator features.
