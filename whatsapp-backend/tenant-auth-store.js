import { BufferJSON, initAuthCreds } from "@whiskeysockets/baileys";
import { createTenantStore } from "./tenant-store.js";

function encode(value) {
  return Buffer.from(JSON.stringify(value, BufferJSON.replacer), "utf8");
}
function decode(value) {
  return JSON.parse(Buffer.from(value).toString("utf8"), BufferJSON.reviver);
}

/**
 * Baileys auth adapter scoped to one server-verified tenant id.
 * Call only after verifying the signed identity issued by the NEXUS Worker.
 */
export async function createTenantPersistentAuthState(authenticatedTenantId) {
  const store = createTenantStore(authenticatedTenantId);
  const credsRecord = await store.read("whatsapp/auth/creds");
  const creds = credsRecord ? decode(credsRecord) : initAuthCreds();
  if (!credsRecord) await store.write("whatsapp/auth/creds", encode(creds));

  const keys = {
    async get(type, ids) {
      const pairs = await Promise.all(ids.map(async id => {
        const safeType = Buffer.from(String(type)).toString("base64url");
        const safeId = Buffer.from(String(id)).toString("base64url");
        const value = await store.read("whatsapp/auth/keys/" + safeType + "/" + safeId);
        return value ? [id, decode(value)] : null;
      }));
      return Object.fromEntries(pairs.filter(Boolean));
    },
    async set(data) {
      const writes = [];
      for (const [type, records] of Object.entries(data || {})) {
        for (const [id, value] of Object.entries(records || {})) {
          const safeType = Buffer.from(String(type)).toString("base64url");
          const safeId = Buffer.from(String(id)).toString("base64url");
          const key = "whatsapp/auth/keys/" + safeType + "/" + safeId;
          writes.push(value === null ? store.delete(key) : store.write(key, encode(value)));
        }
      }
      await Promise.all(writes);
    }
  };

  return {
    state: { creds, keys },
    async saveCreds() {
      await store.write("whatsapp/auth/creds", encode(creds));
    },
    async clear() {
      // Delete only this tenant's auth namespace; preserve their photos/rules/schedule.
      await store.delete("whatsapp/auth/creds");
      await store.delete("whatsapp/auth/auto-connect");
      // Baileys key records are individually addressed and are removed by logout
      // through the tenant-scoped key store before this method is called.
    }
  };
}

export function createTenantWhatsAppStore(authenticatedTenantId) {
  return createTenantStore(authenticatedTenantId);
}
