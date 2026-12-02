# Professor Lido — Cloudflare API

This Worker is the Cloudflare-native API foundation for the platform.

## Cloudflare resources

- Workers: API runtime.
- D1: accounts, conversations, messages, projects.
- R2: private file bucket binding reserved for the upcoming upload endpoints.
- Gemini: called server-side; the API key is a Worker secret, never sent to the browser.

## Configure and deploy

From this directory:

1. Install Node.js LTS, then run `npm install`.
2. Create the D1 database with `npx wrangler d1 create professor-lido-db` and create the R2 bucket with `npx wrangler r2 bucket create professor-lido-uploads`.
3. Copy the D1 `database_id` printed by Wrangler into `wrangler.jsonc` under `d1_databases[0].database_id`. Keep the R2 bucket name aligned with the config.
4. Apply the schema: `npx wrangler d1 migrations apply professor-lido-db --remote`.
5. Add secrets (never put them in Git):
   - `npx wrangler secret put GEMINI_API_KEY`
   - `npx wrangler secret put JWT_SECRET` (use a unique random value of at least 32 characters)
6. Deploy: `npm run deploy`.
7. Deploy the API with `npm run deploy`. Test `/health`, then register a test account using `POST /api/auth/register`.
8. The frontend currently points to `https://professor-lido-api.waleedas044.workers.dev` in `platform/lib/api.ts`. If Cloudflare assigns a different hostname, update that constant. Set `WEB_ORIGIN` to the exact deployed frontend origin (scheme + hostname, no path) before testing browser requests.

## API

- `POST /api/auth/register` — creates a standard user account.
- `POST /api/auth/login` — returns a 12-hour signed bearer token.
- `GET /api/auth/me` — validates the token.
- `GET /api/conversations`, `GET /api/conversations/:id`
- `POST /api/chat`
- `GET /api/projects`, `POST /api/projects`

All account-owned routes require `Authorization: Bearer <token>`. Public registration can only create the `user` role; it cannot self-assign administrator access.

## Important status

This is a first backend foundation, not a complete production release. Before public launch, add email verification and password reset, rate limiting / abuse protection, a controlled first-admin bootstrap process, audit logging, data export/deletion flows, and automated security tests. R2 is bound but private upload/download endpoints and file scanning are not implemented. Admin screens, shared knowledge, image editing, document extraction, and safe code execution are not implemented by this Worker yet.
