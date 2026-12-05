import { WorkerEntrypoint } from "cloudflare:workers";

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
      await storage.deleteRecord(key);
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

async function encryptionKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("WHATSAPP_STORAGE_KEY must be a strong secret.");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function encryptRecord(plaintext, key, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cryptoKey = await encryptionKey(secret);
  const additionalData = new TextEncoder().encode(key);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 },
    cryptoKey,
    plaintext
  );
  return JSON.stringify({
    version: 1,
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext))
  });
}

async function decryptRecord(record, key, secret) {
  const parsed = JSON.parse(record);
  if (parsed?.version !== 1 || typeof parsed.iv !== "string" || typeof parsed.ciphertext !== "string") {
    throw new Error("Invalid encrypted record.");
  }
  const cryptoKey = await encryptionKey(secret);
  return await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: fromBase64(parsed.iv),
      additionalData: new TextEncoder().encode(key),
      tagLength: 128
    },
    cryptoKey,
    fromBase64(parsed.ciphertext)
  );
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
