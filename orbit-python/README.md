# NEXUS ORBIT AI — Cloudflare Python Worker

This service runs FastAPI on Cloudflare Python Workers. It does not use Render, Uvicorn, or a continuously running server process.

## One-time setup

1. Install the Cloudflare CLI and authenticate:
   ```powershell
   npx wrangler login
   ```
2. Create a dedicated KV namespace for support tickets:
   ```powershell
   npx wrangler kv namespace create ORBIT_SUPPORT
   ```
3. Copy the returned namespace ID into `kv_namespaces[0].id` in `orbit-python/wrangler.jsonc`. Do not use the site's ADMIN_KV namespace for public support submissions.
4. Install uv if it is not already installed:
   ```powershell
   winget install --id=astral-sh.uv -e
   ```

## Deploy

Open PowerShell in `E:\NEXUS_LIDO_GIT\orbit-python`:

```powershell
uv sync
uv run pywrangler secret put GEMINI_API_KEY
uv run pywrangler deploy
```

Paste the Gemini API key only into the secure terminal prompt. Do not put it in source code or send it in chat.

After deployment, copy the Worker URL printed by the command. Add this line in `public/index.html` before loading `orbit-widget.js`:

```html
<script>window.NEXUS_ORBIT_API = "https://YOUR-WORKER-URL.workers.dev";</script>
```

Replace the example with the exact URL printed by Cloudflare. Then deploy the website using the project's usual Wrangler command.

## Endpoints

- `GET /` — service information
- `GET /health` — health and configuration status
- `GET /api/v1/site` — NEXUS navigation links
- `POST /api/v1/chat` — Gemini-powered chat
- `POST /api/v1/support` — support ticket stored in the dedicated KV namespace

## Important notes

- Cloudflare Workers runs requests on demand; the laptop does not need to stay on.
- Cloudflare's free plan has usage limits. Gemini API usage may have its own quotas and pricing; check the current terms for the key/account you use.
- The in-memory request guard is a basic per-isolate safeguard, not a global rate limiter. Add Cloudflare rate-limiting rules before opening the service to high traffic.
- KV support tickets are stored under the `support:` prefix. This initial version does not yet include a private admin endpoint for reading tickets.
