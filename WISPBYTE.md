# Wispbyte WhatsApp backend

This branch is dedicated to the Node.js WhatsApp backend deployed by Wispbyte. It is separate from the Cloudflare Worker application on `main`.

## Runtime

- Node.js: 22.x
- Start command: `npm start`
- Entry point: `server.js`
- Listen address: `0.0.0.0`
- Port: provided by Wispbyte through `PORT`

## Required environment

Set these in the Wispbyte server environment, never in Git:

- `WHATSAPP_BACKEND_TOKEN`: random secret, at least 32 characters; must match the Cloudflare Worker secret with the same name.
- `WHATSAPP_STORAGE_KEY`: separate random secret, at least 32 characters. Keep this value unchanged after data is stored or encrypted records cannot be read.
- `DATA_DIR=./data`
- `PORT=12199` (or the port assigned by the panel)

The Cloudflare Worker also needs `WHATSAPP_BACKEND_URL=https://nexus-lido.freesrv.com` and the matching `WHATSAPP_BACKEND_TOKEN`.

## Persistence and safety

Keep the `data/` directory persistent across restarts and deployments. Never upload `.env`, credentials, QR codes, or the `data/` directory to Git. Do not change `WHATSAPP_STORAGE_KEY` after the first encrypted record is written.

## Health check

`GET /health` is a public liveness check. A response with `status: "ok"` confirms the HTTP process is running only; it does not prove that WhatsApp is linked. Protected API routes require the backend bearer token and are accessed through the authenticated Cloudflare Worker proxy.

## Automated checks

The GitHub Actions workflow on this branch installs dependencies, checks JavaScript syntax, starts the backend with temporary CI-only keys and storage, and tests health, authorization, encrypted reply-rule persistence, photo index reads, and schedule reads.
