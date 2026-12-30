# ConnectLoop — Social Media Application v1.0.0

A responsive full-stack social media application for the CodeAlpha internship project. Built with React, TypeScript, Vite, Node.js, Express, MongoDB and Socket.IO.

**Release scope:** finished student/demo application. No further advanced feature expansion is required for this release. Production deployment and external service setup are separate from local project completion.

## Features

| Module            | Included                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Account           | Registration, login, logout, editable profile, avatar and cover, private/public accounts, follow requests, blocking                          |
| Social feed       | Text/image/video posts, edit/delete, likes, comments, bookmarks, hashtags, search, Discover/Following and optional interest-based feed       |
| Stories and reels | 24-hour text/image stories, highlights, story viewers, short videos, thumbnails                                                              |
| Messaging         | Direct and group chats, private image attachments in direct chats, edit/remove, opt-in typing and direct read receipts, group owner controls |
| Calls             | One-to-one WebRTC audio/video, accept/decline, microphone/camera controls, video-call screen sharing, invitation history                     |
| Administration    | Post/account reporting, moderation queue, database metrics, moderator/admin permissions and regular-account suspension                       |
| UI                | Responsive desktop/mobile layout, dark and light theme                                                                                       |

## Quick start (Windows / VS Code)

Install **Node.js 22+**, Git and a local MongoDB server, or use a separate development MongoDB Atlas database.

```powershell
git clone https://github.com/Shaikhsaquib7276/CodeAlpha_SocialMedia.git
cd CodeAlpha_SocialMedia
npm run setup
npm install
npm run dev
```

Open **http://127.0.0.1:5173**. The Express API runs on port 4000. The setup command generates a secure random session secret in `server/.env` only if that file does not exist.

Before starting the app, make sure MongoDB is running. For a local Docker database, run `docker compose up -d mongo`. For Atlas, open `server/.env` and replace MONGODB_URI with your connection string. Keep credentials private and configure Atlas network access. Do not commit .env files.

If you already cloned the project, use `git pull origin main` instead of cloning again. Preserve any local work first.

### Optional services (not needed for basic social features)

- **Video uploads:** install FFmpeg with ffprobe, libx264 and AAC, add it to PATH, or set FFMPEG_PATH and FFPROBE_PATH in server/.env.
- **Email:** set SMTP_URL and MAIL_FROM for verification/recovery. Without SMTP, normal local registration/login still works; real email delivery does not.
- **Calls:** use localhost or HTTPS and grant browser media permissions. For reliable calls across networks configure operator-controlled STUN/TURN. No default external server or paid cloud account is required for local use.

### Optional sample data

Use a dedicated development database. In PowerShell:

```powershell
$env:ALLOW_DEV_SEED="yes"
$env:DEMO_PASSWORD="Choose-your-own-demo-password"
npm run seed
Remove-Item Env:ALLOW_DEV_SEED
Remove-Item Env:DEMO_PASSWORD
```

Three fictional sample accounts are created: maya_creates@example.invalid, arjun_travels@example.invalid and zoya_studio@example.invalid. Use the password you supplied. Existing accounts are not reset. You may also register your own account and create posts normally.

### Admin access

Register a normal account first. Only an authorized database operator should run:

```powershell
$env:ALLOW_STAFF_CHANGE="yes"
npm run staff -- YOUR_USERNAME admin
Remove-Item Env:ALLOW_STAFF_CHANGE
```

Replace YOUR_USERNAME with your registered username, then sign out and sign in. The Moderation menu appears for staff. There is no default admin password or public role escalation endpoint.

## Testing and build

```powershell
npm test
npm run build
```

For the two real FFmpeg tests, install FFmpeg and use:

```powershell
$env:RUN_VIDEO_TESTS="1"
npm test
Remove-Item Env:RUN_VIDEO_TESTS
```

### Verified baseline

The Phase 9 commit `2eeed1c0a84489df6a3ddb8a986c02d89ddd33af` passed GitHub Actions run [52329260519](https://github.com/Shaikhsaquib7276/CodeAlpha_SocialMedia/actions/runs/52329260519): all 122 tests passed (0 failed, 0 skipped), full TypeScript/Vite build succeeded, the disposable MongoDB API smoke test passed, and Docker image build succeeded. This is evidence for that commit, not an assertion of complete browser or production verification. The v1.0 release retains the same application behavior and adds a setup script, release documentation and minor interface copy fixes. Check Actions for the latest commit's checks.

API smoke coverage includes registration, following, group rename/transfer/removal authorization and interest-feed privacy. Full interactive browser, Socket.IO, actual audio/video calls, email delivery and production load/security testing have not been verified end to end.

## Submission and structure

```text
client/       React UI
server/       Express API, database models, services and tests
scripts/      Local setup helper
docs/         API, architecture, development history, test reports
Dockerfile    Multi-stage container build
compose.yaml  Local MongoDB
.github/      CI checks
```

For a project demonstration, register two accounts, follow each other, publish a post, like/comment/bookmark, exchange direct messages, create a story and (with a third account) a group. Demonstrate admin reporting if configured. Reels and calls are optional demonstrations requiring their respective local setup.

- [API reference](docs/API.md)
- [Development history and advanced configuration](docs/DEVELOPMENT-HISTORY.md)
- [Final release notes](docs/RELEASE.md)
- [GitHub Actions](https://github.com/Shaikhsaquib7276/CodeAlpha_SocialMedia/actions)

## Deployment and limitations

Use local protected storage for development or Cloudinary authenticated storage for hosted media. No paid services are activated by this code. See the Render configuration below. Existing local files are not automatically migrated; old files can be read if the original MEDIA_DIR still exists. The existing dependency ranges are not locked yet; generate and commit a lockfile after successful installation for reproducible builds.

Do not treat this student project as a fully audited production social network. Use synthetic test data and do not expose untrusted uploads publicly until operational and security requirements are addressed.


### Render production configuration

One Docker web service serves the frontend and API. Set the following in Render Environment (never commit secrets):

```dotenv
NODE_ENV=production
PORT=4000
TRUST_PROXY=1
APP_ORIGIN=https://YOUR-SERVICE.onrender.com
MONGODB_URI=YOUR_ATLAS_URI
SESSION_SECRET=YOUR_RANDOM_SECRET
MEDIA_DIR=/tmp/connectloop-media
FFMPEG_PATH=/usr/bin/ffmpeg
FFPROBE_PATH=/usr/bin/ffprobe
MEDIA_STORAGE=cloudinary
# Choose either CLOUDINARY_URL or the three split credentials below.
CLOUDINARY_URL=cloudinary://YOUR_API_KEY:YOUR_API_SECRET@YOUR_CLOUD_NAME
# CLOUDINARY_CLOUD_NAME=YOUR_CLOUD_NAME
# CLOUDINARY_API_KEY=YOUR_API_KEY
# CLOUDINARY_API_SECRET=YOUR_API_SECRET
# Optional: select a STUN provider you permit, e.g.
# CALL_STUN_URL=stun:stun.l.google.com:19302
# For cross-network calls, configure a reachable TURN provider:
# CALL_TURN_URL=turn:YOUR_TURN_HOST:3478?transport=udp
# CALL_TURN_SECRET=YOUR_COTURN_SHARED_SECRET
# OR (not both):
# CALL_TURN_USERNAME=YOUR_MANAGED_USERNAME
# CALL_TURN_CREDENTIAL=YOUR_MANAGED_CREDENTIAL
```

If CLOUDINARY_URL is set, it takes precedence over the three split variables. Copy it from the Console API Keys page, replace placeholders, and keep it private. Render logs classify provider failures without printing credentials.

Cloudinary uploads use authenticated delivery; existing application authorization checks
remain in force for posts, stories, profile photos, direct messages and videos.
The API streams private media without exposing Cloudinary signed URLs to browsers.
Videos are validated and compressed locally with FFmpeg, stored along with posters,
and served with byte-range support. Local scratch space is temporary.
Without Cloudinary credentials use MEDIA_STORAGE=local; Render free filesystem is
ephemeral. Old missing files cannot be recovered from MongoDB metadata. Cloudinary
and Render quotas and network latency still apply. Test authenticated delivery in
your actual Cloudinary environment; CI uses only a disposable MongoDB and local storage.

Calling uses mutual follows, HTTPS, browser permissions and authenticated signaling.
STUN helps discover peers, but a TURN relay is needed when direct connectivity fails.
Use an operator-controlled coturn or managed TURN service. CALL_STUN_URL and CALL_TURN_URL accept comma-separated endpoints; all TURN endpoints must use the same credentials. ICE gathering waits up to 30 seconds and uses already gathered candidates if another endpoint stalls. Managed static credentials
are delivered to authenticated call participants, so use scoped/short-lived credentials
where possible. No external ICE provider is activated automatically. Actual media
connection must be tested on two devices on different networks; API signaling tests
do not prove that camera/audio packets can traverse a real network.

### Mobile and media improvements

Post and direct-message images can be opened in a full-screen viewer and downloaded. Video downloads use the same authorized media routes as playback. Group creation lists eligible mutual contacts. Chat messages render safe HTTP(S) links. Call setup uses Trickle ICE (candidate batches and immediate SDP) with authenticated Socket.IO change notifications and REST fallback; it does not wait for all ICE servers to finish gathering. TURN remains necessary for networks that cannot connect directly. No connection latency guarantee is made. CI uses a disposable local relay and simulated devices, not your external TURN account.

## Phase 1 — Background web notifications (FCM)

Optional. Existing in-app notifications work without Firebase. Create a Firebase project, register a Web app, enable the Cloud Messaging HTTP v1 API and FCM Registration API, and generate Web Push certificates in Project settings > Cloud Messaging. Set `FCM_WEB_CONFIG` to the public Firebase web configuration JSON, `FCM_VAPID_PUBLIC_KEY` to the public web push key, and `FCM_SERVICE_ACCOUNT_JSON` to a server-only service-account JSON with permission to send FCM messages in the same project. Do not use a legacy server key, commit the JSON or expose its private key to the client. Configure the service account in Render environment settings; no Firebase database or new hosting service is required. The pinned Firebase browser SDK loads only when needed; the backend uses authenticated FCM HTTP v1. On HTTPS, sign in, open Settings > Background notifications, click Enable and grant permission, then send a test while the page is in the background. Test on two consenting accounts. Incoming audio/video invitation alerts expire after 30 seconds and open Calls; they do not answer calls automatically. New direct/group messages and social activity generate generic alerts with no private message text. Delivery is best effort; OS/browser restrictions, provider outages, sleeping backend, and inactive sessions can prevent or delay it. The device registry is scoped to the signed-in session, limited to five devices, expires after seven days unless refreshed, and is unlinked at logout. Native Android notifications and full background call UI are later phases. No SMS charges or SMS integration.


### Google login and password recovery

Google authentication is optional and uses the existing ConnectLoop session and MongoDB account. Configure a Web application OAuth client in Google Cloud / Google Auth Platform. The authorized redirect URI must be exactly `APP_ORIGIN/api/v1/auth/google/callback` (replace APP_ORIGIN with the actual origin, without a trailing slash). Use `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as server-only environment variables. If either is absent the normal email/password flow remains available. For an OAuth app in Testing, add intended Google test users. Never publish a client secret in the repository or frontend.

New Google sign-ups require a verified Gmail or Google Workspace email. Existing local accounts are never automatically merged: sign in normally, then open Settings → Connected sign-in and confirm your current password before connecting the matching Google account. Google profile photos are not imported; users can upload their own. Google identity is bound by provider subject. Only openid, email and profile scopes are requested, and access tokens are not stored. Google-only users can create a local password via the existing email recovery link once SMTP is configured; their Google password remains separate.

Password recovery uses the existing single-use 30-minute reset link. Set `SMTP_URL` and `MAIL_FROM` using a real mail provider with an authorized sender. No credentials or live provider delivery are tested by CI. If email is not configured, the recovery screen explains this instead of pretending to send email.

Direct-message badges use a private per-account seen marker, updated when the latest incoming message is visible in a focused chat at the bottom of the thread. This is distinct from explicitly sharing a read receipt with the sender. Older explicit receipts are retained for backward compatibility. Group receipt behavior is unchanged. The foreground client attempts to dismiss corresponding tray alerts; system behavior varies by browser and OS.
