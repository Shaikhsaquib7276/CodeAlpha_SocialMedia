# ConnectLoop — Phase 4: stories and group conversations (v0.4.0)

React + TypeScript + Vite, Express + TypeScript, MongoDB/Mongoose. The approved green design is reused from Phase 1. The application contains no pretend API or local fake-auth fallback. The design reference in `docs/` is a separate prototype, not the application.

## What is included

- npm workspaces; same-origin development proxy; production static frontend serving; MongoDB local Docker option; environment validation.
- Registration, login, logout, Mongo-backed sessions, bcrypt password hashes, CSRF checks, basic rate limits and security headers.
- Editable profiles, private accounts, follow/unfollow, approve/reject follow requests, block/unblock, people search.
- Text post creation, editing, removal, public/followers/only-me visibility; chronological Discover and Following feeds, bookmarks, likes and comments; cursor pagination.
- Responsive navigation, dark/light theme, loading and error states. Actual API calls; no fake statistics.

## Phase 3 additions

- Up to four JPEG/PNG/WebP images per post, validated and re-encoded by Sharp; 8 MB per original image; metadata removed by default; authenticated media delivery checks the post and owner on each request. Files are stored on private local disk, not Cloudinary.
- Post search with MongoDB text index, normalized hashtags and post details. New post mentions notify eligible users. Old posts receive hashtags when edited (no automatic backfill).
- SMTP verification on request and password recovery. Hashed, expiring, one-use tokens; password resets revoke prior sessions via a session version. Verification is not required for local registration.
- Notifications for new likes, comments, follows and new-post mentions, with read state and visibility checks.
- Direct text conversations, persistent messages, conversation membership checks, blocked-account restrictions, cursor pagination and duplicate-send protection. Socket.IO transmits authenticated refresh signals only; REST retrieves content. Polling fallback when disconnected.

## Phase 4 additions

- Text and image stories with server-enforced 24-hour expiry, optional highlights, per-story audience, protected media, unique viewer tracking, owner-only viewer listing and deletion. Expired non-highlight stories remain stored until cleaned up; no background cleanup worker is included.
- Groups of 3–12 accounts at creation; invitees must mutually follow the creator. Group membership is checked for every request, and blocked/suspended member combinations deny access. Members can leave; no adding members after creation, invitation acceptance or group admin tools yet.
- Persistent group messages, duplicate-send protection, cursor history and read-watermark counts. Socket.IO refresh signals with polling fallback. Receipts represent opened conversation history, not independently verified human reading. Receipt privacy toggles, delivery receipts, typing and presence are pending.
- Responsive Stories and Groups screens using the existing design. Media remains private local storage; Cloudinary, profile/cover photos, reels, video, calls, moderation and production hardening remain pending.

**Status:** source implementation; 22 dependency-free tests passed (including 9 new Phase 4 policy tests). Dependency installation, full TypeScript type-check, build, real email, media processing, Socket.IO and database integration have NOT been verified. Do not publish this as a production service. npm DNS resolution failed in the development environment.

## Local setup (Windows / VS Code)

1. Install Node.js 22+ and npm, and MongoDB Community Server or Docker Desktop. Alternatively use a dedicated development MongoDB Atlas cluster. Do not use a live production database.
2. Open this folder in VS Code. In the terminal:

```powershell
npm install
Copy-Item server/.env.example server/.env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

3. Open `server/.env`, replace `SESSION_SECRET` with that generated value. Set `MONGODB_URI` to your local instance or Atlas connection string. Atlas credentials must stay in `.env`. Configure network access appropriately, not an unrestricted public allowlist. `NODE_ENV=development` for local use.
4. If using Docker for local MongoDB:

```powershell
docker compose up -d mongo
```

If using Atlas or an already running local MongoDB, skip Docker.

5. Add the following to an existing `server/.env` (keep the existing secret and database connection):

```env
APP_ORIGIN=http://127.0.0.1:5173
MEDIA_DIR=./data/media
# SMTP_URL=smtps://USER:PASSWORD@SMTP_HOST:465
# MAIL_FROM=ConnectLoop <no-reply@example.com>
```

Set real SMTP credentials and a permitted sender to enable verification and recovery. Percent-encode reserved characters in SMTP URL credentials. Use the exact browser origin, without a trailing slash. The media directory must be writable and outside the public web root. Back up MongoDB and media files together. Keep the local disk implementation for development only; it is not appropriate for ephemeral or multiple-instance hosting.

6. Start the app:

```powershell
npm run dev
```

Open http://127.0.0.1:5173. The API runs on port 4000, proxied through Vite. Register a new account; create a second account in a separate browser profile or incognito window to test follows and privacy. `/api/health` is available via the same proxy. Keep both processes running.

## Optional development data

No seed data is needed; registration is open for local testing. For three fictional accounts and posts, add `ALLOW_DEV_SEED=yes` and `DEMO_PASSWORD=<your 12–72 byte password>` to `server/.env` on an isolated development database, then run `npm run seed`. Example login email `maya_creates@example.invalid`. Existing account passwords are not overwritten. Remove seed flags when done. Never seed a production database.

## Tests and production build

```powershell
npm test
npm run build
```

For a private staging smoke test (not public launch), configure a staging Mongo database and HTTPS reverse proxy, set `NODE_ENV=production` and a strong unique `SESSION_SECRET`, and use `TRUST_PROXY=1` only when exactly one trusted reverse proxy is in front of the service. Run `npm start` after building. Production cookies require HTTPS. No production hosting was configured. APP_ORIGIN must be the exact HTTPS site origin in staging; the reverse proxy must support Socket.IO upgrades and long polling. Keep the app and API on one origin; don't split the domains without reviewing cookie, CORS and CSRF configuration.

After installing dependencies, retain the generated `package-lock.json` and commit it; it could not be produced here. Run `npm audit` and review results before release. The dependency ranges are proposed compatible versions, not a verified lockfile.

## API reference

See `docs/API.md` and `docs/PHASE1-ARCHITECTURE.md`. The latter describes the intended full platform rather than the subset implemented here.

## Manual integration smoke test (not executed here)

1. Run npm install, npm test and npm run build; review npm audit and fix problems before deployment.
2. Create two accounts in separate browser profiles. Publish image-only and text/image posts. Copy the protected media URL into a third unauthenticated browser and expect 401; block the other user and expect 404 from their authenticated session.
3. Search a new post by text and hashtag; mention a username in an accessible post and confirm notification visibility. Test an only-me post mentioning another account and expect no notification for that account.
4. Follow, like and comment from the second account; open notifications and mark read. Delete the referenced post and confirm it is no longer accessible via notifications.
5. Start a direct conversation from a user profile, send text from each account, refresh both browsers, disconnect and reconnect; verify messages persist and the polling fallback works. Try accessing the conversation from a third account and expect 404. Block the sender and confirm messaging is denied.
6. With SMTP configured, request verification, confirm the link, then request password reset. Reuse the reset link and expect 400. Confirm previous authenticated sessions are denied after reset and login with the new password works. Check delivery and token expiry.

## Known limitations / next development

- Full dependency install, type check, integration, socket, accessibility, security and browser tests still required. No dependency lockfile until npm install succeeds.
- Cloudinary/S3 integration, video uploads, media cleanup, concurrent quota enforcement, custom image alt-text UI, image carousel viewer, profile/cover photo uploads remain pending. Disk files may remain after failed publishing, deleted posts and upload abandonment.
- Group chats, attachments, typing indicators, delivery/read receipts, presence, last-seen, messaging privacy preferences, message requests, edit/delete messages, durable notifications/outbox and distributed sockets are pending. Current notifications are best-effort; retries after an unlike/unfollow do not create a new notification for the same actor and target.
- Stories, reels, calling, creator analytics, reports, moderation and admin UI remain planned. Account export/deletion, OAuth, automatic verification, legal policies, distributed rate limits, full audit logs and tested backup/restore remain pending.
- Privacy changes and concurrent operations are not transactional across collections; test race conditions. Feeds still materialize eligible author IDs, notification lists use per-item authorization checks, and search uses basic text matching. No load or performance tests. Existing notification and message caches are not immediately invalidated on all remote account/privacy changes; API access is rechecked on requests. Email timing and duplicate registration enumeration require further hardening.
- No GitHub repository supplied. No paid services enabled. Delivered as local source only.

## Phase 5 — Profile media and trust & safety (v0.5.0)

- Profile and cover images use the existing validated private WebP image store. Owners attach or remove their own uploaded images; private account and block rules are enforced on every image request.
- Users can report posts they can view or active accounts. One report per reporter/target, rate limited. Staff can review the report reason and reporter-supplied details; only currently public posts expose text in the moderation queue. No private chat access is added.
- Moderators can dismiss reports or remove public posts. Administrators can also suspend regular accounts, revoking their session version. The report stores the actor, decision, note and resolution time. A claim prevents competing decisions; retry the same action if a processing report was interrupted. Failed reports can be dismissed. This is an initial, non-transactional workflow for the existing standalone MongoDB setup, not a complete audited production moderation system.
- Staff dashboard counts are computed from MongoDB. No hardcoded metrics, default admin or public role-escalation endpoint.

### Staff setup

Register an account normally, then run the role command only on an authorized database. From the repository root in PowerShell:

```powershell
$env:ALLOW_STAFF_CHANGE="yes"
npm run staff -- YOUR_USERNAME admin
Remove-Item Env:ALLOW_STAFF_CHANGE
```

For Bash: `ALLOW_STAFF_CHANGE=yes npm run staff -- YOUR_USERNAME admin`. Replace `admin` with `moderator` or `user` as appropriate. Sign in again after changing roles. The Moderation navigation entry is visible only to staff; server-side role checks are independent of that UI.

### Verification and limitations

The previous 22 dependency-free tests passed in the local Phase 4 source; 18 new pure policy checks passed in the source-generation runtime. The new Node test file covers these same policy rules and is included for local execution. npm registry DNS resolution is unavailable here, so dependency install, TypeScript build, MongoDB integration and browser tests for this increment were not run. Cloudinary, video uploads/reels, typing indicators, presence, chat attachments, WebRTC, appeals and comprehensive moderation auditing remain pending. Private report review with appropriate audited escalation is not included. Local media requires persistent disk and backup; orphan cleanup remains pending.

## Phase 6 — Advanced direct messaging (v0.6.0)

- Send text, compressed image attachments or both in direct conversations. Image reads require current conversation membership, active accounts, no block and a message-bound media record owned by the sender. The existing 8 MB upload and local private WebP storage remain in use.
- Edit your own message text or remove your own message for both participants. Removal clears its text and attachment reference, leaving a tombstone; underlying shared media files and backups are not immediately erased. Images cannot be replaced by editing.
- Explicit read receipts: use the **Share read receipt through latest message** control. No automatic direct-chat read receipt is transmitted simply by opening a thread. Receipts are monotonic by the same ObjectId order used by message pagination. The UI labels persisted messages as Sent, not Delivered.
- Optional typing/activity sharing defaults off on each chat visit. Turn it on to send a conversation-scoped heartbeat while the browser tab is visible. Other participants only see boolean flags, not draft text, devices or exact last-seen timestamps. Typing expires after six seconds, activity after 16 seconds; opt-out attempts immediate deletion. This is active-in-chat activity, not platform-wide presence. MongoDB TTL cleans expired records, and queries check expiry independently of cleanup.
- Existing Socket.IO refresh signals update message data after writes, including edits, removals and explicit read receipts. Activity uses five-second polling, with four-second heartbeats while sharing.

### Phase 6 limitations and verification

No new external credentials or services are needed. This increment covers one-to-one messaging; group attachments, group administration, video/reels, Cloudinary, voice/video calls, global presence, and personalized ranking are still pending. Direct receipts already shared cannot be recalled. Activity may remain visible for at most its short TTL after a tab closes, a connection fails or a session is revoked; block and active-account checks still apply on each request. Local storage requires a persistent disk and media cleanup/backups. The combined dependency-free Node policy suite passed 58/58 (22 earlier tests, 18 moderation tests, 18 direct-message tests). The Phase 5 and 6 policy and test files were fetched from the candidate commit, reproduced locally and verified against their Git blob hashes. Full TypeScript compilation, database/API/browser integration and multi-device/concurrency testing remain unverified: npm registry DNS fails in this environment.

Run `npm install`, `npm test`, `npm run build`, and `npm run dev` after configuring `server/.env`. For an integration smoke test use two regular accounts in separate browser profiles, then a third non-member account. Exercise image-only/text+image messages, retries, edit/remove, explicit receipt sharing, opt-in activity expiry, logout and blocking. Verify that the third account cannot access attachment URLs or activity. See docs/PHASE6-TEST-RESULTS.txt for test scope.

## Phase 7 — Short videos and reels (v0.7.0)

- Upload one MP4/WebM short video (up to 30 MB and 60 seconds) and publish with a caption and existing post visibility. Video is validated with FFprobe, transcoded to H.264/MP4 with AAC audio if present, up to 720×1280 at 30 fps, and given a JPEG poster. The process uses fixed arguments, bounded allocation, timeouts, two upload/transcode slots per process and a per-account upload rate limit.
- Reels is a chronological video-only feed. Video posts also appear in regular feeds, profiles, search and bookmarks. They reuse existing post likes, comments, report/moderation, ownership, captions, hashtags and share-link APIs. The existing edit action can change caption and visibility; replacing a video requires a new post.
- Native video controls, poster, manual playback, and offscreen/hidden-tab pause. Video and poster endpoints check current post visibility and asset ownership on every request; Express supports byte ranges for seeking. No public media URL.
- Video assets use local protected storage under MEDIA_DIR/videos. A development quota of 30 assets per user applies. A failed upload attempts to clean temp/output files; process crashes and abandoned successful uploads still need an operator cleanup policy.

### Video setup

Install a maintained FFmpeg build with ffprobe, libx264 and AAC support on your host. Add the binaries to PATH, or configure FFMPEG_PATH and FFPROBE_PATH in server/.env. No extra npm dependencies are needed. Existing text and image features still work without FFmpeg; video uploads fail with a clear service error if binaries are missing.

Run npm install, npm test, npm run build and npm run dev as usual. Open Reels → Create reel.

To exercise the real transcoder tests with Node (FFmpeg installed), in PowerShell:

```powershell
$env:RUN_VIDEO_TESTS="1"
npm test
Remove-Item Env:RUN_VIDEO_TESTS
```

Bash: RUN_VIDEO_TESTS=1 npm test. The two process tests are skipped by default when this flag is absent.

### Limits before production

This is a bounded synchronous local video-processing implementation for a small development deployment, not an isolated production media worker. Before exposing uploads publicly, use a separately isolated low-privilege worker, hard CPU/memory/disk limits, a maintained FFmpeg build, abuse scanning, storage quotas, queue, cleanup and operational monitoring. Hosting request timeouts may require asynchronous processing. Long or variable-duration inputs without usable metadata are rejected. The 60-second limit permits tiny container rounding in the output. Cloudinary/private cloud migration, adaptive bitrate streaming, personalized ranking, audio/video calls, and advanced group tools remain pending. No paid services are configured. Persist and back up media alongside MongoDB. Deleted posts lose authorized video access, but source assets/backups aren't immediately erased.

Tests: 79/79 dependency-free Node tests passed with RUN_VIDEO_TESTS=1, including a real synthetic FFmpeg transcode and malformed-video rejection. Full npm install/build, browser, upload API and live MongoDB integration could not be run because registry DNS remains unavailable.

## Phase 8 — One-to-one WebRTC calling (v0.8.0)

- Start an audio or video invitation from Calls or an existing direct conversation. Both accounts must be active, mutually following, unblocked members of the conversation. An incoming banner and Calls screen use periodic authenticated requests. The recipient explicitly accepts or declines; media is requested only once accepted. Browser microphone/camera permission is required.
- WebRTC uses non-trickle ICE: the caller sends one offer after acceptance and ICE gathering; the recipient sends one answer. The authenticated HTTP signaling routes validate current permissions, call state, and a device claim derived from session plus a random client UUID. A unique partial index prevents multiple live calls per conversation. A 45-second invitation deadline and per-participant 45-second leases handle abandonment; the browser refreshes state every 2.5 seconds. Terminal transitions remove stored SDP and device keys, and history is retained for approximately 30 days. Expiry cleanup runs at startup, every 15 seconds while the server runs, and on call access/history/incoming. Expired SDP may remain until a sweep succeeds or the history TTL runs; production needs monitored cleanup.
- Native media transport via RTCPeerConnection, mute, camera enable/disable and user-initiated screen sharing (video calls only, replace outgoing video track, no screen audio). Local tracks are stopped on end, navigation, permission failure or signaling failure. Call history records invitation outcomes, not proof of connected media or a precise duration. No recording.
- Secure context required: HTTPS or localhost. No default third-party ICE server. Configure an operator-controlled STUN server and optionally a TURN relay supporting the shared-secret REST authentication scheme (e.g. coturn with use-auth-secret/static-auth-secret). The server generates two-hour HMAC credentials for accepted claimed calls. Keep CALL_TURN_SECRET server-only. Without STUN/TURN calls may only work on some local or direct networks. Peer addresses may be exposed to the other participant through normal WebRTC ICE. Media is encrypted by WebRTC transport; this is not a claim of independently verified end-to-end identity security.
- Initial development scope: one-to-one only, no push ringing, group calls, device handoff, renegotiation/reconnect, platform-wide busy enforcement or independent call QoS metrics. Closing/navigating from the call page ends the local call, with best-effort end signaling. A block or session revocation is detected on the next state request. A local watchdog stops media after approximately 15 seconds without a successful state response while browser timers are running; suspended/background browser timers may delay cleanup. Already transmitted media cannot be recalled. Production needs a dedicated signaling channel, continuous cleanup, TURN infrastructure and browser/network integration tests.

### Calling setup

No new npm packages required. In server/.env optionally configure CALL_STUN_URL and both CALL_TURN_URL/CALL_TURN_SECRET. Do not use the example hostnames as real endpoints. Run npm install, npm test, npm run build and npm run dev. Sign in as two mutually following accounts in separate browser profiles, create a conversation, open Calls and accept on the second account. Use headphones to prevent audio feedback. Test on HTTPS or localhost; for cross-network testing configure a trusted TURN relay.

Verification: 24 new dependency-free call-policy tests passed in Node. Phase 7 previously passed 79 tests (including 2 FFmpeg process tests); those were not rerun for this increment. Full build, browser media, actual peer connections, MongoDB/API, TURN, concurrency and cross-network tests are not verified. npm registry lookup was unavailable in the current environment. See docs/PHASE8-TEST-RESULTS.txt.

## Phase 9 — Group administration, interests and delivery checks (v0.9.0)

- Group owners can rename a group, remove current members, and transfer ownership to an active unblocked current member. Management remains available to the owner when a group is otherwise unavailable due to a block/inactive member. Blocked or inactive member names are hidden in the management screen. Owners must transfer before leaving a group with other members; existing orphaned groups from older versions need an operator repair. New member invitations and moderator roles within a group are not included in this increment. Group membership changes use an atomic owner/member snapshot predicate. A request already authorized before removal may complete; removal does not erase copies already received.
- Private interest preferences: up to 10 explicit hashtags, editable and clearable under Settings. The optional For you tab filters the already-authorized feed by matching hashtags and sorts newest first, using the existing cursor. No behavior tracking, hidden scoring or private-message analysis. Empty preferences return an empty feed; Discover and Following remain unchanged.
- Multi-stage Dockerfile with Node 22 and FFmpeg, non-root runtime and health check. GitHub Actions CI definition installs dependencies, runs policy/FFmpeg tests, builds TypeScript/Vite, runs an API smoke test against disposable MongoDB, and builds the image. It does not deploy, publish images or use production credentials. There is no package lock yet, so dependency installation is not fully reproducible; generate and commit a lockfile after a successful install, then switch to npm ci.
- CI smoke uses synthetic accounts in connectloop_ci only. Do not run the smoke script against a real database. The CI-only secret is not a deployment secret.

### Production-style container build (staging only)

```bash
docker build -t connectloop:local .
docker volume create connectloop_media
docker run --rm -p 127.0.0.1:4000:4000 --env-file /path/to/your/server.env -e NODE_ENV=production -e MEDIA_DIR=/app/media -v connectloop_media:/app/media connectloop:local
```

Set a real SESSION_SECRET, reachable MONGODB_URI, HTTPS APP_ORIGIN and TRUST_PROXY=1 only behind a trusted single reverse proxy that sets forwarded headers. For production, route the HTTPS site and Socket.IO through that proxy. The loopback example exposes only a local staging port; secure cookies require HTTPS (or an appropriate localhost development configuration). MongoDB running on the host must be reachable from inside the container, not 127.0.0.1 inside it. Use Atlas or an operator-configured private Docker network. Persist media and MongoDB; test backup/restore. Set SMTP and ICE credentials separately. Do not expose untrusted video processing publicly without sandboxing and resource limits.

### Verification

19 new Node policy tests passed locally using Node v22.16.0; both policy and test files matched the candidate Git blob hashes. Previous phases accumulated 103 tests with historical passes; the combined suite was not rerun for Phase 9 here. npm registry DNS and Docker availability prevent local build/container verification. Check GitHub Actions for actual CI outcomes. Cloudinary, PWA/offline installation, new group invitations, ranked recommendations, deployment, and full security/browser/scale testing remain pending.
