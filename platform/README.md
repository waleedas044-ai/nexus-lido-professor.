# NEXUS LIDO PROFESSOR — Platform V3

This is a separate development platform. The currently deployed Cloudflare website and `main` branch remain untouched.

## Browser application and active API

- Next.js 15 + TypeScript frontend.
- Cloudflare Worker API in `cloudflare-api/` is the API configured in `lib/api.ts`.
- Cloudflare D1 stores accounts, conversations, messages, projects, and rate-limit counters.
- Gemini is called only from the Worker; keep `GEMINI_API_KEY` in Worker secrets.
- Browser login uses an HttpOnly cookie session; the frontend keeps only a display hint in localStorage.

The separate `apps/api/` FastAPI + PostgreSQL implementation is an earlier local prototype. Its `x-workspace-user` development header is not authentication. Do not expose that prototype publicly or use it as the V3 production API.

## Local frontend development

1. Install Node.js LTS.
2. Open PowerShell in the `platform` directory.
3. Run `npm install`.
4. Configure the local frontend API URL and a local/test API environment. Do not point experimental work at production data.
5. Run `npm run dev` and open `http://localhost:3000`.

For the Cloudflare API's local setup, read `cloudflare-api/README.md`. The V3 frontend requires the API's exact CORS origin and cookie credentials to be configured consistently.

## Implemented foundation

- Responsive Arabic-first RTL workspace dashboard.
- Separate chat page with conversation history stored in D1.
- Gemini chat requests are made server-side.
- Account registration/login with signed HttpOnly cookie sessions.
- Owner-scoped conversation and project reads/writes.
- Initial admin-only user listing endpoint.
- D1-backed rate limits for authentication, chat, and write operations.
- Explicit in-development labels for modules that are not implemented.

## Not production-ready

- This branch has not been built, deployed, or live-tested as part of the current changes.
- D1 migrations and Worker secrets must be checked in the intended Cloudflare environment.
- The frontend and API must be deployed together because the V3 API now uses cookie sessions rather than browser-stored bearer tokens.
- Email verification, password recovery, session revocation, admin role-management UI, audit logs, backups, upload validation/scanning, private R2 endpoints, image generation/editing, document extraction, and isolated code execution remain incomplete.
- The first administrator must be provisioned through a controlled owner operation; public registration cannot create an administrator.
- No automated penetration test or production security certification has been performed.

Never commit API keys, JWT secrets, database passwords, or real user data. Do not deploy this branch without explicit approval and a tested rollback plan.


## Cloudflare Workers deployment for the V3 frontend

The V3 Next.js frontend is deployed as a Cloudflare Worker using the OpenNext adapter. Its Wrangler configuration is in this directory and intentionally uses the existing Worker name `nexus-lido-professor`, so the public hostname can remain unchanged after a reviewed release.

### Cloudflare Workers Builds settings

Before merging/deploying this frontend release, update the existing `nexus-lido-professor` Workers Build settings to:

- Root directory: `/platform`
- Build command: `npx @opennextjs/cloudflare build`
- Deploy command: `npx @opennextjs/cloudflare deploy`

Do not change the API Worker build settings. Do not deploy the V3 frontend from the repository root: the root `wrangler.jsonc` belongs to the legacy Worker.

### Required coordinated release checks

1. Confirm the separate `professor-lido-api` Worker build is successful and its `/health` endpoint responds.
2. Confirm the intended D1 database and migration state before applying any migration.
3. Confirm the API Worker has its required secrets configured in Cloudflare. Never put secrets in this repository.
4. Confirm API `WEB_ORIGIN` exactly matches the public frontend origin: `https://nexus-lido-professor.waleedas044.workers.dev`.
5. Build and preview this frontend with the OpenNext/Workers runtime before switching production traffic.
6. Keep the previous successful Worker deployment available as the rollback target. Verify the homepage, login, registration, chat, and cookie/CORS behavior before calling the release complete.

This configuration does not itself deploy the app or modify Cloudflare dashboard settings. Do not run the deploy command until the API, database, secrets, origin, and rollback plan have been verified. The V3 UI still contains modules explicitly marked as previews or under development.
