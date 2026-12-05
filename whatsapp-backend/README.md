# NEXUS WhatsApp backend

This directory is the Node.js service image that runs as a Cloudflare Container
behind the existing NEXUS Worker. It does not create a second public website.

## Current stage

- Node.js HTTP container and readiness endpoint: implemented.
- Worker-to-Container routing: implemented in the feature branch.
- Owner-only API gate: reuses the existing HttpOnly NEXUS admin session.
- Encrypted durable record gateway: implemented using the Container's Durable
  Object SQLite storage and AES-256-GCM encryption in the Worker runtime.
- Baileys QR pairing and WhatsApp socket: not implemented yet.
- Photo library, scheduler, and automatic replies: not implemented yet.

The health endpoint deliberately reports `whatsappConnected: false`. No QR or
connection state is fabricated.

## Required Cloudflare secrets

Before starting the container, configure both secrets on the existing Worker:

- `WHATSAPP_STORAGE_KEY`: a unique, randomly generated secret with at least
  32 characters. It is used to derive the AES-256-GCM encryption key. Keep a
  secure offline backup; losing it makes saved session records unrecoverable.
- `WHATSAPP_STORAGE_TOKEN`: a separate random secret used only to authenticate
  requests from the container to its private storage gateway.

Do not commit either value or send either value in chat. The gateway is exposed
to the container through a scoped outbound intercept, not a public HTTP route.
Records are scoped to this WhatsApp Durable Object and encrypted before they
are written to its SQLite-backed persistent storage. AES-GCM authenticates
both the ciphertext and its record key.

The gateway accepts GET, PUT, and DELETE at
`http://nexus.storage/<record-key>`; each record is limited to 1 MiB.
Container filesystem state remains disposable and is not used for credentials.

## Requirements

- Cloudflare Workers Paid plan with Containers enabled.
- Docker-compatible engine on the deployment machine.
- Existing NEXUS Worker secrets and bindings must remain configured.
- The owner must have a valid NEXUS admin session before calling
  `/api/whatsapp/*`; the Studio does not add a separate login form.

## Local container smoke test

From this directory:

```sh
npm install
npm start
```

Then request `http://localhost:3000/health`.

## Next implementation stage

Add a custom Baileys auth adapter backed by the private storage gateway. It
must persist both credentials and Signal keys, restore them before opening a
socket, and be tested across a real Container restart before QR pairing is
enabled. Do not use Baileys' multi-file disk helper as the durable store.

Baileys is an unofficial WhatsApp Web integration and may stop working or cause
account restrictions. No message or contact access should be added unless the
owner explicitly approves a narrowly scoped feature.
