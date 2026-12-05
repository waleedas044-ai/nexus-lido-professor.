# NEXUS WhatsApp backend — Wispbyte build

Standalone Node.js 22 backend for Wispbyte. It must be called only by the NEXUS Cloudflare Worker after the existing owner/admin session check.

## Startup
- Runtime: Node.js 22
- Startup file: `server.js`
- Install dependencies from `package.json`
- Start command: `npm start`

## Required environment variables
- `PORT`: supplied by the host.
- `WHATSAPP_BACKEND_TOKEN`: random secret with at least 32 characters. The Cloudflare Worker sends it as a Bearer token. Never expose it to browser code.
- `WHATSAPP_STORAGE_KEY`: a separate random secret with at least 32 characters. Encrypts persisted session and Studio records using AES-256-GCM.
- `DATA_DIR`: optional persistent directory; defaults to `./data`.

Keep the two secrets different. Do not commit real secrets. Losing or changing `WHATSAPP_STORAGE_KEY` makes existing encrypted records unreadable.

## Privacy and storage
Session credentials, pairing keys, photos, schedule settings, and reply rules are encrypted at rest. Incoming message text is inspected only in memory for matching a reply rule; message text, sender identifiers, contacts, and chat history are not stored. Keep the data directory persistent and private.

## Before use
The backend is not ready for public use until the Cloudflare Worker proxy is configured with the backend URL and token, then tested end-to-end. `/health` is a public liveness probe; every other endpoint requires the service token.

Baileys is an unofficial WhatsApp Web integration and may stop working if WhatsApp changes its protocol. Avoid bulk messaging or spam.
