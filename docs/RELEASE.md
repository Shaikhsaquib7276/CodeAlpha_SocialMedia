# ConnectLoop v1.0.0 — Student project release

Scope frozen at the user's request: finish the application instead of adding more advanced modules.

## Verified baseline

- Phase 9 commit: 2eeed1c0a84489df6a3ddb8a986c02d89ddd33af
- GitHub Actions run: 52329260519; job: 161843761814; conclusion: success.
- Job log: 122 tests, 122 passed, 0 failed, 0 skipped.
- TypeScript/Vite build, disposable MongoDB smoke test, Docker image build: passed.
- API smoke covers registration, following, group administration and interest feed privacy.
- This release changes the version, setup helper, documentation and interface text; check its own CI status before asserting a fresh build pass.

## Final local acceptance checklist

1. npm run setup; set MongoDB connection and start the database.
2. npm install; npm run dev; open the local UI.
3. Register and sign in, publish/edit/delete a post, like/comment/save from another account.
4. Follow another user, exercise private-account follow approval and blocking.
5. Send a direct message and image; create a group with three mutual-follow eligible accounts.
6. Create a story; upload a reel if FFmpeg is installed.
7. Test mobile layout and dark mode; use staff CLI for moderation demonstration.
8. Run npm test and npm run build.

## Deferred intentionally

Cloudinary, PWA, group calls, later member invitations, production hosting, comprehensive browser/security/load tests. SMTP and STUN/TURN remain optional operator-configured services. No real credentials or production data are included. Local media and database require backups.

The previous phase-by-phase notes are archived in DEVELOPMENT-HISTORY.md; historical test limitations there refer to the date of each phase, not the current baseline.
