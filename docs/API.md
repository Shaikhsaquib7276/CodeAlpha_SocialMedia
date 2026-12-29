# Implemented API contract (draft)

Base `/api/v1`. JSON requests and responses. All social endpoints require a valid session. First GET `/auth/session` to obtain a session CSRF token; include `X-CSRF-Token` for every mutation. Successful register/login rotates session and returns the new token. All client requests use same-origin cookies. Error shape `{ "error": "message" }`.

| Method     | Path                 | Input / output                                           |
| ---------- | -------------------- | -------------------------------------------------------- |
| GET        | /auth/session        | user or null, csrf                                       |
| POST       | /auth/register       | email, username, displayName, password; user + csrf      |
| POST       | /auth/login          | email, password; user + csrf                             |
| POST       | /auth/logout         | 204                                                      |
| PATCH      | /auth/profile        | displayName, bio, privateAccount; user                   |
| GET        | /feed                | mode=discover/following/saved; cursor; items, nextCursor |
| POST       | /posts               | text, visibility (public/followers/only-me)              |
| PATCH      | /posts/:id           | text, visibility; owner only                             |
| DELETE     | /posts/:id           | soft removal; owner only                                 |
| PUT/DELETE | /posts/:id/likes     | idempotent add/remove                                    |
| PUT/DELETE | /posts/:id/bookmarks | private save/remove                                      |
| GET        | /posts/:id/comments  | optional before; paginated comments                      |
| POST       | /posts/:id/comments  | text                                                     |
| DELETE     | /comments/:id        | comment author or post owner                             |
| GET        | /users               | q; up to 20 matching public profile summaries            |
| GET        | /users/:id           | profile summary, follow counts/status                    |
| GET        | /users/:id/posts     | cursor; visibility-filtered page                         |
| PUT/DELETE | /users/:id/follow    | follow/request or unfollow/cancel                        |
| GET        | /follow-requests     | pending incoming requests                                |
| PATCH      | /follow-requests/:id | accept: boolean                                          |
| PUT/DELETE | /users/:id/block     | block/unblock                                            |
| GET        | /blocks              | blocked profiles                                         |

## Acceptance tests to run with a real database

- Register two users; reject invalid input and duplicate email/username; log in/out and verify old session is unusable.
- Reject every write with missing/wrong CSRF token; verify regenerated token works.
- Create public, followers-only and only-me posts; verify second account sees only permitted content in feed and direct comment/like requests.
- Turn account private; second user must request and be approved to see posts; block second user and verify visibility is revoked. Test both directions.
- Verify duplicate likes and bookmarks are prevented, comments persist, non-owners cannot edit/remove posts, deleted posts disappear.
- Verify cursor paging, user search, mobile layouts, keyboard navigation and refresh persistence. Test server restart with persistent sessions.

## Phase 3 endpoints

All mutation requests require X-CSRF-Token from GET /api/v1/auth/session, with same-origin session cookies. All routes below require authentication except forgot/reset/verification confirmation. Paths are relative to /api/v1.

| Method     | Path                          | Input / behavior                                                                                       |
| ---------- | ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| POST       | /auth/forgot                  | JSON {email}; generic success for eligible accounts, 503 if SMTP not configured                        |
| POST       | /auth/reset                   | JSON {token,password}; one-use 30 minute token, revokes older sessions                                 |
| POST       | /auth/verification/request    | Sends a 24 hour verification link; SMTP required                                                       |
| POST       | /auth/verification/confirm    | JSON {token}; confirms mailbox                                                                         |
| POST       | /media                        | Raw JPEG/PNG/WebP bytes; optional X-Image-Alt ASCII header; returns {id}                               |
| GET        | /posts/:postId/media/:mediaId | Private WebP response after post authorization                                                         |
| GET        | /posts/:id                    | Single visible post                                                                                    |
| POST/PATCH | /posts or /posts/:id          | JSON {text,visibility,mediaIds?}; up to 4 owned media IDs; existing media retained if omitted on patch |
| GET        | /discover/posts?q=...         | Text search; cursor optional                                                                           |
| GET        | /discover/posts?tag=...       | Normalized hashtag search; cursor optional                                                             |
| GET        | /notifications                | Visible notifications; before cursor optional                                                          |
| PATCH      | /notifications/read-all       | Mark caller's notifications read                                                                       |
| PATCH      | /notifications/:id/read       | Mark own notification read                                                                             |
| GET        | /conversations                | List available direct conversations; before cursor optional                                            |
| POST       | /conversations                | JSON {userId}; returns existing or new direct conversation {id}                                        |
| GET        | /conversations/:id/messages   | Member-only messages; before cursor optional                                                           |
| POST       | /conversations/:id/messages   | JSON {clientId:UUID,text}; idempotent for sender/conversation/clientId                                 |

Socket.IO connects at /socket.io with `auth: {csrf}` and the same session cookie. The server accepts only the configured browser origin (or same-host no-origin requests with valid session and token). No client subscription events are supported. The server emits `refresh` with no message content; authenticated REST requests retrieve current state. See README for unverified integration scenarios and limitations.

## Phase 4 — authenticated APIs (CSRF for writes)

| Method | Path                   | Body / notes                                                   |
| ------ | ---------------------- | -------------------------------------------------------------- |
| GET    | /stories               | before cursor                                                  |
| POST   | /stories               | text, optional owned mediaId, visibility                       |
| GET    | /stories/:id/media     | protected WebP                                                 |
| PUT    | /stories/:id/view      | record unique viewer                                           |
| GET    | /stories/:id/viewers   | owner only, before cursor                                      |
| PATCH  | /stories/:id           | highlight boolean                                              |
| DELETE | /stories/:id           | owner only                                                     |
| GET    | /groups                | before cursor                                                  |
| POST   | /groups                | name, members array of 2–11 other account IDs (mutual follows) |
| GET    | /groups/:id/messages   | before cursor                                                  |
| POST   | /groups/:id/messages   | clientId UUID, text                                            |
| PUT    | /groups/:id/read       | messageId in same group                                        |
| DELETE | /groups/:id/membership | leave group                                                    |

All group reads/writes enforce membership and current block/status restrictions except leaving, which always permits a current member to exit.

## Phase 5 APIs (authenticated, CSRF on mutations)

| Method | Endpoint                                      | Description                                                                          |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------ |
| PUT    | /profile-media                                | `{slot:"avatar" or "cover",mediaId:ObjectId or null}`; attach owned image or remove  |
| GET    | /users/:id/profile-media/:slot                | Access-controlled WebP image; private/no-store                                       |
| POST   | /reports                                      | `{targetType:"user" or "post",targetId,reason,details?}`; duplicate returns 409      |
| GET    | /moderation/summary                           | Moderator/admin aggregate database metrics                                           |
| GET    | /moderation/reports?status=pending&before=... | Staff queue, 30 per page; public text only                                           |
| PATCH  | /moderation/reports/:id                       | `{action:"dismiss" or "remove-post" or "suspend-user",note}`; suspend requires admin |

Staff changes are made by an authorized operator using the CLI, not an API. Processing claims can be retried by the original actor with the same action. Review notes and actor IDs persist in the report. No private conversations are exposed.

## Phase 6 — direct messaging

All endpoints require a valid session, conversation membership (except clearing one's own activity), active participants and no block. CSRF is required for mutations.

| Method | Endpoint                                     | Body / purpose                                                                                             |
| ------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| GET    | /conversations/:id/messages?before=...       | Existing paginated results plus hasImage, deleted, edited, read and ownLastReadId                          |
| POST   | /conversations/:id/messages                  | {clientId:UUID,text?:string,imageId?:ObjectId}; text or owned image required; upload via POST /media first |
| GET    | /conversations/:id/messages/:messageId/image | Message-bound private WebP, no-store                                                                       |
| PATCH  | /conversations/:id/messages/:messageId       | {text}; sender only                                                                                        |
| DELETE | /conversations/:id/messages/:messageId       | Sender only; clears content and keeps tombstone                                                            |
| PUT    | /conversations/:id/read                      | {messageId}; explicitly share read progress through other participant's visible message                    |
| GET    | /conversations/:id/activity                  | {active,typing}; other participant's unexpired shared activity only                                        |
| PUT    | /conversations/:id/activity                  | {clientId:UUID,typing:boolean}; session-scoped 16-second heartbeat                                         |
| DELETE | /conversations/:id/activity                  | {clientId:UUID}; clear own heartbeat, even when conversation becomes inaccessible                          |

Image uploads remain validated and compressed by the existing media router. Deleted messages cannot be edited or used to access an attachment. Same message client ID with different content returns 409. The read receipt advances only, and is never automatically sent by a direct thread fetch.

## Phase 7 — Video posts and reels

| Method | Endpoint                    | Purpose                                                                                                    |
| ------ | --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| POST   | /videos                     | Authenticated raw MP4 or WebM upload, CSRF header, max 30 MB; returns id, duration, width, height and size |
| POST   | /posts                      | Existing post payload accepts optional videoId instead of mediaIds; asset must belong to caller            |
| PATCH  | /posts/:id                  | Caption/visibility edit preserves video reference                                                          |
| GET    | /feed?mode=reels&cursor=... | Chronological video-only feed; existing visibility checks and pagination                                   |
| GET    | /posts/:id/video            | Private H.264 MP4, supports byte ranges, no-store                                                          |
| GET    | /posts/:id/video/poster     | Private JPEG thumbnail, no-store                                                                           |

Post objects include hasVideo. The video reference is not a public asset URL. Video and poster routes enforce the same visiblePost policy as existing images. All existing post engagement and report endpoints apply. Upload returns 422 for invalid media, 503 if processing unavailable/busy, 413 for oversized bodies and 429 for quota/rate limits.

## Phase 8 — Call signaling

All routes require an active session; mutations require CSRF. Starting and live-state/signaling/accept requests enforce mutual follows, conversation membership, and blocks. Decline/end remain possible without mutual following so that users can terminate invitations.

| Method | Path                      | Body / result                                                                                               |
| ------ | ------------------------- | ----------------------------------------------------------------------------------------------------------- |
| POST   | /calls                    | {conversationId,kind:"audio" or "video",clientId:UUID}; create ringing invite                               |
| GET    | /calls/incoming           | Eligible incoming invites with caller profile                                                               |
| GET    | /calls/history?before=... | Finished invitation outcomes, 30 per page                                                                   |
| PUT    | /calls/:id/accept         | {clientId:UUID}; callee only, atomically claim device                                                       |
| PUT    | /calls/:id/decline        | Callee only while ringing                                                                                   |
| PUT    | /calls/:id/end            | {clientId:UUID}; claimed participant                                                                        |
| PUT    | /calls/:id/state          | {clientId:UUID}; renew accepted lease; return state, authorized SDP and configured ICE servers              |
| PUT    | /calls/:id/signal         | {clientId:UUID,type:"offer" or "answer",sdp:string}; max 24,000 UTF-8 bytes, once per side after acceptance |

SDP is not returned in history or incoming lists. Signaling is not media recording. Server expiry and history are independent of browser playback state.

## Phase 9

| Method | Path                            | Purpose                                                                          |
| ------ | ------------------------------- | -------------------------------------------------------------------------------- |
| GET    | /preferences/interests          | Current account's private hashtag preferences                                    |
| PUT    | /preferences/interests          | {interests:string[]}; normalized, at most 10 unique hashtags; [] clears          |
| GET    | /feed?mode=interests&cursor=... | Authorized matching posts, chronological pagination                              |
| GET    | /groups/:id/management          | Owner-only group metadata and member roster                                      |
| PATCH  | /groups/:id/management          | {action:"rename",name} or {action:"remove" or "transfer",userId}; owner only     |
| DELETE | /groups/:id/membership          | Existing member leave; current owner must first transfer if other members remain |

Group management may be used to remove unavailable members. New members cannot be added through this endpoint. Ownership or membership changes during an update return 409. All mutations require CSRF and authenticated sessions.
