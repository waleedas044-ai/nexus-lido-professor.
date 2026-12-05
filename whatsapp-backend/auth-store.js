import { BufferJSON, initAuthCreds } from "@whiskeysockets/baileys";

const STORAGE_ORIGIN = "http://nexus.storage";
const TOKEN = process.env.WHATSAPP_STORAGE_TOKEN;

function encodeSegment(value) {
  return Buffer.from(String(value), "utf8").toString("base64url");
}

async function storageRequest(key, method, body) {
  if (!TOKEN) throw new Error("Encrypted storage token is not configured.");
  const response = await fetch(`${STORAGE_ORIGIN}/${key}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body ? { "Content-Type": "application/octet-stream" } : {})
    },
    ...(body ? { body } : {})
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Encrypted storage request failed: ${response.status}`);
  return method === "GET" ? Buffer.from(await response.arrayBuffer()) : true;
}

function serialize(value) {
  return Buffer.from(JSON.stringify(value, BufferJSON.replacer), "utf8");
}

function deserialize(value) {
  return JSON.parse(Buffer.from(value).toString("utf8"), BufferJSON.reviver);
}

export async function hasSavedCredentials() {
  return Boolean(await storageRequest("creds", "GET"));
}

export async function getAutoConnectPreference() {
  const value = await storageRequest("state/auto-connect", "GET");
  return value?.toString("utf8") === "1";
}

export async function setAutoConnectPreference(enabled) {
  await storageRequest(
    "state/auto-connect",
    "PUT",
    Buffer.from(enabled ? "1" : "0", "utf8")
  );
}

export async function createPersistentAuthState() {
  const credsRecord = await storageRequest("creds", "GET");
  const creds = credsRecord ? deserialize(credsRecord) : initAuthCreds();
  if (!credsRecord) await storageRequest("creds", "PUT", serialize(creds));

  const keys = {
    async get(type, ids) {
      const entries = await Promise.all(ids.map(async id => {
        const recordKey = `keys/${encodeSegment(type)}/${encodeSegment(id)}`;
        const value = await storageRequest(recordKey, "GET");
        return value ? [id, deserialize(value)] : null;
      }));
      return Object.fromEntries(entries.filter(Boolean));
    },

    async set(data) {
      const writes = [];
      for (const [type, records] of Object.entries(data || {})) {
        for (const [id, value] of Object.entries(records || {})) {
          const recordKey = `keys/${encodeSegment(type)}/${encodeSegment(id)}`;
          writes.push(value === null
            ? storageRequest(recordKey, "DELETE")
            : storageRequest(recordKey, "PUT", serialize(value)));
        }
      }
      await Promise.all(writes);
    }
  };

  return {
    state: { creds, keys },
    async saveCreds() {
      await storageRequest("creds", "PUT", serialize(creds));
    }
  };
}

export async function clearPersistentAuthState() {
  await storageRequest("_session", "DELETE");
}

export async function readPersistentRecord(key) {
  return await storageRequest(key, "GET");
}

export async function writePersistentRecord(key, value) {
  await storageRequest(key, "PUT", Buffer.from(value));
}

export async function deletePersistentRecord(key) {
  await storageRequest(key, "DELETE");
}
