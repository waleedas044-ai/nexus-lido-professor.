import { WorkerEntrypoint } from "cloudflare:workers";
import { encryptRecord, decryptRecord } from "./whatsapp-crypto.js";

const MAX_RECORD_BYTES = 1024 * 1024;
const KEY_PATTERN = /^[a-zA-Z0-9._/-]{1,180}$/;

export class WhatsAppStorageGateway extends WorkerEntrypoint {
  async fetch(request) {
    if (!["GET", "PUT", "DELETE"].includes(request.method)) {
      return Response.json({ error: "Method not allowed." }, { status: 405 });
    }

    const token = this.env.WHATSAPP_STORAGE_TOKEN;
    const supplied = request.headers.get("Authorization") || "";
    if (!token || !constantTimeEqual(supplied, `Bearer ${token}`)) {
      return Response.json({ error: "Unauthorized storage gateway." }, { status: 401 });
    }

    const key = new URL(request.url).pathname.replace(/^\/+/, "");
    if (!KEY_PATTERN.test(key) || key.split("/").some(part => part === "." || part === "..")) {
      return Response.json({ error: "Invalid storage key." }, { status: 400 });
    }

    const containerId = this.ctx.props?.containerId;
    if (typeof containerId !== "string" || !containerId) {
      return Response.json({ error: "Storage scope is unavailable." }, { status: 503 });
    }

    const id = this.env.WHATSAPP_BACKEND.idFromString(containerId);
    const storage = this.env.WHATSAPP_BACKEND.get(id);

    if (request.method === "GET") {
      const encrypted = await storage.readRecord(key);
      if (!encrypted) return new Response(null, { status: 404 });
      try {
        const plaintext = await decryptRecord(encrypted, key, this.env.WHATSAPP_STORAGE_KEY);
        return new Response(plaintext, {
          headers: {
            "Content-Type": "application/octet-stream",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          }
        });
      } catch {
        return Response.json({ error: "Stored record could not be authenticated." }, { status: 500 });
      }
    }

    if (request.method === "DELETE") {
      if (key === "_session") await storage.clearAuthRecords();
      else await storage.deleteRecord(key);
      return new Response(null, { status: 204 });
    }

    if (Number(request.headers.get("Content-Length") || 0) > MAX_RECORD_BYTES) {
      return Response.json({ error: "Storage record is too large." }, { status: 413 });
    }
    const plaintext = await request.arrayBuffer();
    if (plaintext.byteLength > MAX_RECORD_BYTES) {
      return Response.json({ error: "Storage record is too large." }, { status: 413 });
    }

    try {
      const encrypted = await encryptRecord(plaintext, key, this.env.WHATSAPP_STORAGE_KEY);
      await storage.writeRecord(key, encrypted);
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ error: "Encrypted storage is not configured." }, { status: 503 });
    }
  }
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
