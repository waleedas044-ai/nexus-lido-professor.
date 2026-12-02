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
