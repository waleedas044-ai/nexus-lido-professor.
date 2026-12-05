# NEXUS WhatsApp backend

This Node.js service runs as a Cloudflare Container behind the existing NEXUS
Worker. It does not create a second public website.

## Implemented in this branch

- Node.js container and readiness endpoint.
- Owner-only Worker route using the existing HttpOnly NEXUS admin session.
- Encrypted record gateway backed by the Container Durable Object's SQLite
  storage. Records use AES-256-GCM with a fresh nonce and authenticated record
  key.
- Custom Baileys auth store persists credentials and Signal keys through that
  gateway; it does not use the disposable container filesystem.
- QR connection, connection status, disconnect, and automatic session restore
  are implemented as backend endpoints.
- Full history sync is disabled. The service does not subscribe to chat or
  contact events. It listens only for new `messages.upsert` notifications and
  processes eligible incoming direct-message text in memory for configured
  reply rules.

## Required Cloudflare secrets

Configure both secrets on the existing Worker before starting the container:

- `WHATSAPP_STORAGE_KEY`: unique random secret, at least 32 characters. It
  derives the AES-256-GCM key. Keep a secure offline backup; losing it makes
  saved session records unrecoverable.
- `WHATSAPP_STORAGE_TOKEN`: separate random secret used only by the container
  to authenticate to its private storage gateway.

Do not commit either value or send either value in chat. The gateway is exposed
to the container through a scoped outbound intercept, not a public HTTP route.
The stored ciphertext is scoped to the WhatsApp Durable Object. Each record is
limited to 1 MiB.

## Backend routes

These routes are reachable only through the Worker route protected by the
existing owner admin session:

- `GET /api/whatsapp/status`
- `POST /api/whatsapp/connect`
- `POST /api/whatsapp/disconnect`
- `GET /api/whatsapp/replies` (returns configured reply templates only)
- `PUT /api/whatsapp/replies` (stores up to 100 encrypted reply templates)

The QR is returned as a data URL only to the authenticated owner. The service
does not log the QR or credentials.

## Requirements and limitations

- Cloudflare Workers Paid plan with Containers enabled.
- Docker-compatible engine on the deployment machine.
- Existing NEXUS Worker secrets and bindings must remain configured.
- The owner must already have a valid NEXUS admin session; the Studio does not
  add a separate login form.
- The first QR scan and the reconnect-after-restart test require a real
  WhatsApp account and an actual deployed Container. They cannot be simulated
  by the local health endpoint.

Baileys is an unofficial WhatsApp Web integration and is not affiliated with
WhatsApp. It can break when WhatsApp changes its protocol and may expose the
account to restrictions. Review WhatsApp's terms and account-security risks
before pairing. Do not use this connection for bulk messaging or spam.

The auto-reply handler inspects only the text of new incoming direct messages
while the event is being handled. It does not store message text, message
payloads, sender JIDs, phone numbers, contact names, chat lists, or message
history in Durable Object storage, D1, files, or logs. A short-lived in-memory
message-ID cache prevents duplicate processing and is cleared as it expires.
Only the owner's configured reply templates are stored, encrypted. Group,
status, broadcast, newsletter, and outgoing messages are ignored. No chat or
contact event listeners are registered. The handler sends at most the first
matching configured reply for a message.

## Multi-account isolation (development branch)

The multi-tenant implementation on `feat/whatsapp-multitenant-isolation` uses the V3 Cloudflare API account session, not the legacy owner-admin session. The API signs a short-lived identity containing the authenticated account and session IDs; this backend verifies the signature, audience, scope, and expiry before selecting a tenant store. Browser-supplied tenant IDs are ignored.

Set `WHATSAPP_IDENTITY_SECRET` on both the V3 Cloudflare API Worker and this Wispbyte service to the same independent random secret (at least 32 characters). It must be different from `WHATSAPP_BACKEND_TOKEN` and `WHATSAPP_STORAGE_KEY`. Never commit or share its value. The Wispbyte API uses the verified account ID to isolate Baileys credentials, reply rules, photos, schedules, QR status, message handling, reconnect timers, and logout.

The encrypted tenant registry restores accounts configured for automatic reconnect after a backend restart. The current manager is designed for one Wispbyte process; do not scale it to multiple replicas without a shared socket lease/coordination layer. The multi-tenant branch is not production-ready until its GitHub Actions tests and a two-account live integration test pass.
