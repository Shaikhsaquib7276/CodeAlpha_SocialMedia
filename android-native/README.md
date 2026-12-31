# ConnectLoop native Android — phase 1 prototype
Native Kotlin / Jetpack Compose, no WebView or TWA. Connects to the existing HTTPS API with in-memory session cookies and CSRF. Separate application ID so the old APK can coexist. Open android-native in Android Studio with JDK 17, SDK 36 and Gradle 8.11.1 (install Gradle locally or use CI; wrapper not yet included).
Build: gradle :app:assembleDebug :app:lintDebug
Implemented initial UI/API paths: email login, register, forgot-password request, feed/text posts/likes, people search, direct chat list, text send/read display, private seen update on inbox open, profile display and logout. Manual refresh only; first page only. Sessions are deliberately in-memory and are lost on process death.
Not implemented: Google OAuth native exchange, live socket updates, FCM, calls, media rendering/upload, group chat, persistent encrypted session, offline caching, full accessibility, pagination, device testing, release signing. Existing backend only has direct conversations; groups need backend changes. No production server code changed.
CI builds a debug APK, not a production release. Do not claim runtime verification from compilation alone.

## Phase 2 — authentication hardening
Android Keystore AES-GCM encrypted session cookie storage, session restore, logout cleanup, expired-session recovery, password confirmation, native reset via pasted email recovery link/token. Google sign-in is intentionally not wired to the website browser session: it requires a separate secure native OAuth exchange on the backend and Google client configuration. Never copy browser cookies or client secrets into the APK. No server deployment changed. Build and real account tests pending.

## Phase 3 — native UI polish
Material 3 bottom navigation, persistent System/Light/Dark preference, branded connecting screen, scrollable auth forms, initial avatars, feed cards, unread chips, chat bubbles and automatic scroll to latest message. Current timestamps are displayed as UTC HH:mm, not device-local time. No screenshot or device UI verification yet. No real-time updates or media support added in this phase.

## Phase 4 and partial phase 5
Added image picker/upload/display, comments, saved/following feed, bookmarks, follow/unfollow, text post edit/delete, visibility, feed pagination, profile editing, image messages, and temporary chat polling every 5 seconds while composition is active. Pending: lifecycle-safe Socket.IO, privacy-aware read receipts, group chats, videos/reels, notifications, calls, offline, reliable retry and test coverage. No backend changed. Compilation and device validation pending.

## Phase 5/6 — realtime and in-app activity
Socket.IO authenticated with existing cookie jar and CSRF, lifecycle-gated connection, refresh fallback, opt-in typing heartbeat, private seen marker when bottom visible, explicit shared read receipt, server unread count and in-app notification list/read actions. Native FCM delivery, calls, group messaging and offline persistence not implemented. No server deployment modified. Build and device validation required.

## Phase 4 video completion pass
Added MP4/WebM selection, bounded temporary-file upload, authenticated Media3 playback in a dialog, poster and reels feed filter. Actual playback/transcoding and lifecycle testing pending. Reels are a feed filter, not an immersive vertical player. No backend deployment changes.

## v0.6.1 build stabilization
Fixed Socket.IO builder compilation failure by setting inherited OkHttp factories on options. Added APK signature verification and emulator launch smoke test before APK upload. Updated message time display and scrollable feed filters. Runtime tests for accounts, media, and calls remain separate.

## v0.7.0 group and push integration
Native group list, create using mutual contacts, text messaging and explicit read markers via existing phase4 APIs. Group refresh currently uses foreground polling; group management and media attachments pending. Firebase service and opt-in device registration require registering com.connectloop.nativeapp in the SAME Firebase project as the existing server, adding app/google-services.json locally or repository Actions secret FIREBASE_ANDROID_CONFIG (raw JSON). Build without it remains supported. Push data are generic, no lock-screen message contents, no incoming call UX; delivery/permissions/token rotation must be tested. No production server changes.

## v0.7.1 encrypted offline snapshots
SQLite with Android Keystore AES-GCM encrypted JSON page payloads, per-account keys in lookup, max 30 pages / one-hour retention, cleared on logout and invalid session. Read-only fallback for feed, inbox and direct thread when network I/O fails during an authenticated app session. No offline sign-in, queued sends, media caching, or Room migration. Not end-to-end encryption. Firebase auto-init disabled until explicit token registration. Tests pending.

## v0.8.0 native one-to-one call prototype
Native WebRTC peer connection with microphone/camera runtime permission, outgoing and incoming call controls, REST signaling (state lease, SDP, ICE candidates), configured server STUN/TURN, remote video renderer, microphone mute, camera toggle and speaker routing. Calls are foreground-only and end locally on background; no Telecom/foreground service, local preview, Bluetooth routing, background incoming call UI, full ICE restart or group calls. Existing backend mutual-follow policy unchanged. Requires compile/lint and real two-device web/native interop tests. No backend changes or production deploy.

## v0.8.1 — reliability pass
Direct text messages are saved in an encrypted SQLite outbox before network send; explicit retry reuses server idempotency UUID. Maximum 100 per account; clear on logout. No background auto-send or offline sign-in. Image send retries retain upload ID and UUID while the composer is unchanged. Bounded image reads and sampled decoding reduce memory risk. Group owner rename/remove/transfer and leave controls use existing management routes. Compilation and device validation pending. Google sign-in, voice/document attachment backend, automatic sync and background calling remain open.

## v0.9.0 redesign branch
Teal/indigo design system, system sans typography, animated auth hero, native icon navigation, compact chat header and composer, conversation search, full-row chat opening, message ticks, feed action icons and on-demand composer, profile metrics and loaded post grid, activity rows. Existing backend unchanged; compile and device validation required.

## v0.9.1 design pass
Full-window foreground call dialogs, call icon controls, remote video rendering, vertical reels pager (muted autoplay with player controls), group message bubbles, and custom launcher icon. Uses built-in Android sans-serif, not downloaded fonts. Profile banner is decorative and loaded post count is not a total; actual avatar/cover upload and detailed profile interactions remain outside this pass. UI build and device testing pending.

## v0.10.1 approved visual reference implementation
Native UI follows the approved dark midnight/teal/indigo mockups, uses actual server data and retains light mode. New story create/view/highlight, real avatar and cover updates, Explore people and posts, carousel media, compact chat navigation, call history, separate settings and composer, custom nav, immersive reels with loading/retry, mute and play controls, and real local call preview/camera switching. No fake verified badges, fabricated counts, call encryption guarantee, song metadata, voice/document controls or video effects. Profile count is loaded items, not a total. Google/Firebase remain optional and not configured here. Build and physical two-device tests required.

## v0.10.3 Firebase Android configuration
The supplied Firebase Android client configuration matches `com.connectloop.nativeapp` and project `connectloop-7de62`. The public client configuration is committed in `app/google-services.json`; no server service account is included. CI validates the package/project. Settings includes a push test using the existing `/push/test` backend endpoint; successful provider acceptance does not guarantee device delivery. Render must use matching Firebase project credentials and FCM must be enabled. Google login is separate. Debug signing remains ephemeral; use a stable protected keystore for production updates.

## v0.11.0 — Phase 1 calling engine
An explicitly started camera/microphone foreground service owns media and signaling independently of Compose and screen visibility. It maintains the server lease, provides an ongoing end-call notification, bounded renewable wake lock, ringback and foreground incoming ringtone. SDP retries reuse identical descriptions, receive constraints and receiver fallback are added, and ICE reconnect uses existing resume API. No background auto-answer or process-death recovery; Android/OEM and network constraints still apply. Validate on two physical devices, including lock-screen and cross-network TURN. Existing call screen styling retained for Phase 2. Google sign-in remains pending.
