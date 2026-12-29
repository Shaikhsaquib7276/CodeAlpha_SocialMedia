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

Use local protected media storage for the student project. A Dockerfile and CI pipeline are included; public hosting is not activated. Production needs HTTPS, a trusted reverse proxy, a strong session secret, private MongoDB access, persistent media storage/backups, and isolated media processing. No Cloudinary, PWA, group calls or new member invitations are required for the final student/demo release. No paid services have been activated. The existing dependency ranges are not locked yet; generate and commit a lockfile after a successful installation for reproducible builds.

Do not treat this student project as a fully audited production social network. Use synthetic test data and do not expose untrusted uploads publicly until operational and security requirements are addressed.
