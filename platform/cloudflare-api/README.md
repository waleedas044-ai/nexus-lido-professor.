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
2. Create the D1 database and R2 bucket in the Cloudflare dashboard, or use Wrangler resource creation.
3. If you create resources manually, keep the names in `wrangler.jsonc` exactly aligned. Add the generated D1 database ID under `d1_databases[0].database_id`.
4. Apply the schema: `npx wrangler d1 migrations apply professor-lido-db --remote`.
5. Add secrets (never put them in Git):
   - `npx wrangler secret put GEMINI_API_KEY`
   - `npx wrangler secret put JWT_SECRET` (use a unique random value of at least 32 characters)
6. Deploy: `npm run deploy`.
7. Test `/health`, then register a test account using `POST /api/auth/register`.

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
