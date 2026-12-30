# NEXUS LIDO PROFESSOR — Cloudflare API

This Worker is the backend used by the V3 browser client. The deployed legacy site is not changed by work on this branch.

## Architecture

- Cloudflare Workers runs the API.
- D1 stores accounts, conversations, messages, projects, and rate-limit counters.
- Gemini is called server-side. `GEMINI_API_KEY` is a Worker secret and is never returned to the browser.
- Browser sessions use a signed, 30-day `HttpOnly; Secure; SameSite=None; Partitioned` cookie. A D1-backed session record supports per-device revocation and logout-all. The frontend sends credentialed requests and never stores session tokens in localStorage. CHIPS cookie behavior still needs browser end-to-end verification.
- CORS accepts only exact origins listed in `WEB_ORIGIN`; requests with a different Origin are rejected.

## Security controls in this branch

- Registration: at most 3 attempts per IP hash per hour.
- Login: at most 5 attempts per IP hash per 15-minute window; successful login clears that IP's failed-attempt counter.
- Chat: at most 30 requests per account per hour and 60 per IP hash per hour.
- Project and conversation writes: at most 60 per account per hour.
- IP addresses are SHA-256 hashed before being used as rate-limit keys; raw IPs are not stored in D1.
- Request bodies have route-specific size limits.
- Login responses do not reveal whether an email address exists.
- User-owned conversation and project queries always include the authenticated account ID.
- Public registration can only create the `user` role.
- `/api/admin/*` routes require a database-backed `admin` role; `GET /api/admin/users` is the initial protected admin endpoint.
- Responses include basic browser security headers.

These are first-layer protections, not a claim that the platform is fully penetration-tested or production-certified. The limits are per-IP/account and do not stop a distributed attack by themselves.

## Configure and deploy (not performed by this change)

1. From this directory run `npm install`.
2. Confirm `wrangler.jsonc` points to the intended existing D1 database. Do not create a second database unless that is explicitly intended.
3. Review and apply the migrations to the intended database:
   `npx wrangler d1 migrations apply professor-lido-db --remote`
   This applies `0001_initial.sql`, `0002_rate_limits.sql`, and `0003_sessions.sql` when they have not already been applied.
4. Add/update Worker secrets through Wrangler (never commit them):
   - `npx wrangler secret put GEMINI_API_KEY`
   - `npx wrangler secret put JWT_SECRET` (unique random value, at least 32 characters).
   - `npx wrangler secret put SMM_ENCRYPTION_KEY` (a separate unique random value, at least 32 characters; used to encrypt the provider API key at rest).
   - `npx wrangler secret put WHATSAPP_BACKEND_TOKEN` (must match the private Wispbyte service token).
   - `npx wrangler secret put WHATSAPP_IDENTITY_SECRET` (unique random value, at least 32 characters; use the same value on Wispbyte, and keep it separate from both other secrets).
5. Set `WEB_ORIGIN` to the exact V3 frontend origin (scheme + hostname, no path). For local development, use the local origin in a local-only configuration; do not leave localhost in production.
6. Run `npm run typecheck`, then test locally against a non-production D1 database.
7. Only after review and explicit approval, deploy with `npm run deploy`.

Do not run database migrations or deploy against production until the database ID, current schema state, and frontend origin have been verified. The V3 API now uses cookie sessions, so the frontend and API must be deployed as a coordinated release; deploying only this Worker would break older clients that still expect bearer tokens.

## SMM Center setup (feature branch)\n\n- Apply `0006_smm_center.sql` to the intended D1 database after confirming the migration history.\n- Configure `SMM_ENCRYPTION_KEY` as a Worker secret before saving the provider key.\n- The provider key is encrypted with AES-GCM before it is stored; it is never returned to the browser.\n- Newly synchronized services remain hidden until an administrator sets a sale rate and enables them.\n- The customer UI currently supports browsing and quote calculation only. Order submission is intentionally not enabled until the exact provider Add Order contract and a payment/credit workflow are reviewed.\n\n## API

- `POST /api/auth/register` — creates a standard user and sets an HttpOnly session cookie.
- `POST /api/auth/login` — verifies credentials and sets an HttpOnly session cookie.
- `POST /api/auth/logout` — revokes the current session and clears the cookie.
- `GET /api/auth/me` — returns the current authenticated user.
- `GET /api/auth/sessions` — lists active sessions owned by the account.
- `POST /api/auth/sessions/revoke` — revokes one session owned by the account.
- `POST /api/auth/logout-all` — revokes all sessions for the account.
- `GET /api/conversations`, `GET /api/conversations/:id`
- `POST /api/chat`
- `GET /api/projects`, `POST /api/projects`, `PATCH/DELETE /api/projects/:id`
- `GET /api/admin/users` — administrators only.
- `GET /api/smm/catalog` — authenticated users; lists only services enabled by an administrator.
- `/api/smm/admin/*` — administrator-only provider configuration, balance test, service synchronization, and service pricing/visibility.
- `POST /api/smm/admin/provider/status` — query one order or up to 100 orders.
- `POST /api/smm/admin/provider/refill` — create one or multiple provider refill requests.
- `POST /api/smm/admin/provider/refill-status` — query one or multiple refill statuses.
- `POST /api/smm/admin/provider/cancel` — request cancellation for up to 100 provider orders.

## Admin bootstrap

New accounts are always created with role `user`. There is intentionally no public endpoint for granting admin rights. A trusted owner must verify the intended account, then promote that exact account through a reviewed, authenticated D1 administrative operation. Never expose an admin bootstrap token or create an admin password in frontend code.

## Not implemented yet

Email verification, password recovery, audit logs, automated security tests, upload validation/scanning and private R2 endpoints, image generation/editing, document extraction, and isolated code execution. Admin user listing is present, but full role-management UI is not. UI placeholders must not be treated as working features.


### WhatsApp account isolation (development branch)

The authenticated V3 account session is checked against D1 before the API issues a 45-second signed identity for the private Wispbyte backend. The backend verifies that identity and uses its signed subject as the tenant key. The user proxy deliberately blocks the internal `/api/whatsapp/schedule/tick` endpoint; the cron path is not a user operation.
