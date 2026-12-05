# NEXUS WhatsApp backend — foundation

This directory is the Node.js service image that runs as a Cloudflare Container
behind the existing NEXUS Worker. It does not create a second public website.

## Current stage

- Node.js HTTP container and readiness endpoint: implemented.
- Worker-to-Container routing: implemented in the feature branch.
- Owner-only API gate: reuses the existing HttpOnly NEXUS admin session.
- WhatsApp QR/session connection: not implemented in this foundation change.
- Persistent encrypted Baileys auth storage: not implemented yet.
- Photo library, scheduler, and automatic replies: not implemented yet.

The health endpoint deliberately reports `whatsappConnected: false`. No QR or
connection state is fabricated.

## Requirements

- Cloudflare Workers Paid plan: Containers are not available on the Free plan.
- Docker-compatible engine running on the machine used for deployment.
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

## Important persistence constraint

Container filesystem state is ephemeral across sleep/restarts. Do not store
Baileys credentials only on the container disk. The next implementation stage
must use encrypted durable storage and restore credentials before opening a
WhatsApp socket. Do not enable QR pairing until that storage and owner
authorization have been tested.
