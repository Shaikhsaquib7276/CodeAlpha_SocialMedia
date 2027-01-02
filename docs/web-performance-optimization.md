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
