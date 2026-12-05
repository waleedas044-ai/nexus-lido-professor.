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
- The service deliberately does not subscribe to message, chat, or contact
  events. Full history sync is disabled.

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

The backend does not read, store, or process private messages or contacts.
Automatic replies and profile-photo changes are not implemented by this stage.
