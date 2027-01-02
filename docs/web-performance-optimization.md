# Web performance pass 1

Scope: web client only, based on main 4be07b2. No Android code, production hosting, database schema, server routes, or Firebase changes.

- Bound ordinary GET requests, retain session startup behavior; TanStack queries retry transient failures at most twice with backoff. No blanket mutation retry.
- Pass query cancellation into feed, reels and direct message reads.
- Preserve loaded in-memory content on transient feed/chat errors; do not deliberately persist private messages or feed in browser storage.
- Coalesce generic real-time invalidations within 120 ms; call-specific events remain immediate.
- Show sending state instantly, reconcile successful direct messages from the authoritative response, retain existing client UUID retry semantics. Not a persistent offline outbox.
- Memoize chat bubbles, lazy load reels/admin routes, defer ordinary feed video loading, asynchronously decode images, and preload only the next reel's metadata where connection hints allow.
- CI adds network-policy tests and runs existing checks on the new branch.

Remaining: actual browser profiling/benchmarks, database indexes and backend profiling (shared with Android), persistent offline outbox, optimistic likes/comments, upload compression, CDN/HLS and virtualized long lists. No performance gain is claimed until measured.

## Advanced optimization pass

- Web IndexedDB opt-in, account-scoped AES-GCM browser-local encryption. First-page snapshots for supported feed/conversation paths (1 hour, 36 pages); text-only durable outbox (7 days, 100 messages), idempotent client IDs, reconnect/periodic retry, explicit failure/discard, logout cleanup. No offline login, no closed-browser delivery guarantee, no persistent media or full history. Browser-local key is not E2EE.
- Optimistic reactions and comments, targeted invalidation; failed non-idempotent comment writes are not retried.
- Best-effort browser image downscaling/compression (JPEG/WebP, 1600px, preserve original if not materially smaller); server still validates uploads.
- Measured placeholders for long feed/chat lists, pin interacted items and accessibility setting to render all. No virtualization on small lists.
- Mongo compound indexes, batched inbox authorization/contact/receipt lookup, bounded query concurrency, mapped feed decorations.
- Redis optional REST cache for non-authoritative post counts only. Set REDIS_REST_URL, REDIS_REST_TOKEN and environment-specific REDIS_CACHE_NAMESPACE in hosting secrets. No auth/visibility/chat caching; 8s TTL and mutation invalidation, timeout/circuit breaker; Mongo fallback. Redis service not provisioned by code.
- Optional HLS_ENABLED=1. Local: two FFmpeg renditions for new uploads (requires persistent MEDIA_DIR); existing clips fall back to MP4. Cloudinary: authenticated adaptive manifest/segments through authorized backend proxy, on-demand transform availability/account quota and delivery must be verified. HLS.js loads only on use; MP4 fallback. Never return provider signed URLs or remove existing access checks. Additional bandwidth/CPU/storage costs possible. No live provider config changed.
- Immutable Vite fingerprinted assets. Local disposable bounded concurrent API load probe and browser navigation/resource benchmark output in CI. Browser regression exercises offline outbox. No production load test.
- SQLite remains an Android technology in this project; web uses IndexedDB. Android source untouched. Shared backend changes are additive/compatible but require regression testing before production deployment.

### Verification and privacy hardening

- Cross-tab session-change invalidation; cached resources deleted on explicit authorization rejection; queue update cannot intentionally recreate a discarded row. Browser session expiry removes local access.
- Cloud HLS part tokens are encrypted, scoped to post and asset, expiring, and only allow the configured authenticated Cloudinary host/path. No raw signed provider URL is exposed. Local rendition access tested using a private post and a different user. Provider-side transformation still requires real account validation.
- CI uses the existing tsx test runner for TypeScript imports, pinned HLS package checksum, a mocked Redis contract, authenticated feed/inbox/thread load probe, and real-browser offline outbox/HLS regressions. CI logs provide measurements; no speed claim before tests pass.

### Further regression fixes

- Replaced the existing unread-badge correlated aggregate with bounded conversation batches using the same receipt boundary as direct chat unread counts. The baseline main CI already failed the grouped badge assertion at api-smoke.mjs:494; the change preserves block and active-account checks.
- Single-post/media entitlement checks now query only the target author relationship, reducing overhead on every image/video request. Additional covering indexes for public authors and viewer reactions.
- Local HLS generation now uses a single bounded in-process worker after successful MP4 upload, with readiness recorded on the asset. It is optional and not a durable job queue; old clips and work lost on restart fall back to MP4. Do not enable local HLS on ephemeral storage without accepting that limitation.
- Performance load and browser tests run independently after a successful build, so an unrelated legacy API regression cannot suppress measurements.

### Playback/chat hotfix
- Reported production symptoms: video fails to play and messages/chats feel slow. Live authenticated requests and Render logs are not available from the GitHub connection, so the exact production cause remains unconfirmed.
- Standard posts restore direct authenticated MP4 playback. Adaptive reels retain bounded fallback on fatal errors and startup/buffering stalls. Original MP4 must still exist and be reachable; HLS stays optional.
- Online text messages use a direct idempotent POST even with offline storage enabled, unless there is an existing pending message in that conversation. On a transient failure the same UUID is persisted for retry. The composer no longer waits for background query invalidation. Offline worker retains events arriving while a flush is running.
- CI starts/stops the actual Node child instead of the npm wrapper. Browser regression adds an online send check with offline storage enabled. No Render settings, Android files, or production data changed.
