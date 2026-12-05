import { BufferJSON, initAuthCreds } from "@whiskeysockets/baileys";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, unlink, readdir } from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const RECORD_DIR = path.join(DATA_DIR, "records");
const secret = process.env.WHATSAPP_STORAGE_KEY || "";

if (secret.length < 32) {
  throw new Error("WHATSAPP_STORAGE_KEY must contain at least 32 characters.");
}
const encryptionKey = createHash("sha256").update(secret, "utf8").digest();

async function ensureStorage() {
  await mkdir(RECORD_DIR, { recursive: true, mode: 0o700 });
}

function encodeSegment(value) {
  return Buffer.from(String(value), "utf8").toString("base64url");
}

function recordPath(key) {
  const safe = String(key || "");
  if (!safe || safe.length > 500 || safe.startsWith("/") || safe.includes("\\") || safe.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Invalid storage key.");
  }
  return path.join(RECORD_DIR, encodeSegment(safe) + ".enc");
}

function encrypt(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from("NEX1"), iv, cipher.getAuthTag(), encrypted]);
}

function decrypt(payload) {
  if (payload.length < 32 || payload.subarray(0, 4).toString("ascii") !== "NEX1") {
    throw new Error("Encrypted storage record has an invalid format.");
  }
  const iv = payload.subarray(4, 16);
  const tag = payload.subarray(16, 32);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(32)), decipher.final()]);
}

async function readRecord(key) {
  await ensureStorage();
  try {
    return decrypt(await readFile(recordPath(key)));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function writeRecord(key, value) {
  await ensureStorage();
  const destination = recordPath(key);
  const temporary = destination + "." + randomBytes(6).toString("hex") + ".tmp";
  await writeFile(temporary, encrypt(Buffer.from(value)), { mode: 0o600 });
  await writeFile(destination, await readFile(temporary), { mode: 0o600 });
  await unlink(temporary).catch(() => {});
}

async function deleteRecord(key) {
  await ensureStorage();
  try { await unlink(recordPath(key)); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
}

function serialize(value) {
  return Buffer.from(JSON.stringify(value, BufferJSON.replacer), "utf8");
}
function deserialize(value) {
  return JSON.parse(Buffer.from(value).toString("utf8"), BufferJSON.reviver);
}

export async function hasSavedCredentials() {
  return Boolean(await readRecord("creds"));
}
export async function getAutoConnectPreference() {
  const value = await readRecord("state/auto-connect");
  return value?.toString("utf8") === "1";
}
export async function setAutoConnectPreference(enabled) {
  await writeRecord("state/auto-connect", Buffer.from(enabled ? "1" : "0", "utf8"));
}

export async function createPersistentAuthState() {
  const credsRecord = await readRecord("creds");
  const creds = credsRecord ? deserialize(credsRecord) : initAuthCreds();
  if (!credsRecord) await writeRecord("creds", serialize(creds));

  const keys = {
    async get(type, ids) {
      const entries = await Promise.all(ids.map(async id => {
        const value = await readRecord(`keys/${encodeSegment(type)}/${encodeSegment(id)}`);
        return value ? [id, deserialize(value)] : null;
      }));
      return Object.fromEntries(entries.filter(Boolean));
    },
    async set(data) {
      const writes = [];
      for (const [type, records] of Object.entries(data || {})) {
        for (const [id, value] of Object.entries(records || {})) {
          const key = `keys/${encodeSegment(type)}/${encodeSegment(id)}`;
          writes.push(value === null ? deleteRecord(key) : writeRecord(key, serialize(value)));
        }
      }
      await Promise.all(writes);
    }
  };

  return {
    state: { creds, keys },
    async saveCreds() { await writeRecord("creds", serialize(creds)); }
  };
}

export async function clearPersistentAuthState() {
  await ensureStorage();
  const files = await readdir(RECORD_DIR);
  const targets = ["creds", "state/auto-connect"];
  for (const file of files) {
    if (targets.some(key => file === encodeSegment(key) + ".enc")
      || file.startsWith(encodeSegment("keys/"))) {
      await unlink(path.join(RECORD_DIR, file)).catch(() => {});
    }
  }
}
export async function readPersistentRecord(key) { return await readRecord(key); }
export async function writePersistentRecord(key, value) { await writeRecord(key, Buffer.from(value)); }
export async function deletePersistentRecord(key) { await deleteRecord(key); }
