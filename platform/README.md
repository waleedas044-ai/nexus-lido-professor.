# THE PROFESSOR LIDO — Platform V3

A separate development branch; the currently deployed Cloudflare website is untouched.

## Stack
- Next.js 15 + TypeScript frontend
- FastAPI + SQLAlchemy async backend
- PostgreSQL (pgvector-ready) for persistent conversations and projects
- Redis service provisioned for future queues/cache
- Docker Compose for local development

## Windows startup
1. Install Docker Desktop and Node.js LTS.
2. Open PowerShell in the `platform` directory.
3. Copy `.env.example` to `.env` and add your Gemini key locally (never commit it).
4. Run `docker compose up --build`.
5. In a second PowerShell window run `npm install`, then `npm run dev`.
6. Open http://localhost:3000 and API docs at http://localhost:8000/docs.

## Current implemented foundation
- Responsive bilingual-ready RTL workspace shell (Arabic first).
- Dedicated chat page with persistent conversation history in PostgreSQL.
- Gemini server-side chat endpoint; key is read only from backend environment.
- Project create/list API and PostgreSQL tables.
- PostgreSQL and Redis services.

## Not production-ready yet
The current `x-workspace-user` header is a local-development placeholder, not authentication. Do not expose this API publicly. Verified accounts, JWT/session authorization, admin RBAC, upload validation and private object storage, database migrations, rate limits, audit logs, backups, and isolated code execution are still required. Image editing/generation and document extraction workers are not implemented yet. UI presence does not mean those features work.


## Cloudflare API connection status
The login/register screen, authenticated API helper, chat page, and projects page are wired to the Cloudflare Worker API. The frontend currently expects `https://professor-lido-api.waleedas044.workers.dev`; change `platform/lib/api.ts` if your Worker hostname differs. The Worker still needs D1/R2 resource creation, its D1 database ID in `wrangler.jsonc`, the `GEMINI_API_KEY` and `JWT_SECRET` secrets, an exact `WEB_ORIGIN`, deployment, and live testing. Login tokens are currently stored in browser localStorage; this is a foundation, not a final hardened session design.
