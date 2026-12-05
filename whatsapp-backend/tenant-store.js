import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes
} from "node:crypto";
import { mkdir, readFile, writeFile, unlink, rename, readdir } from "node:fs/promises";
import path from "node:path";

const DATA_DIR = path.resolve(process.env.DATA_DIR || "./data");
const TENANT_DIR = path.join(DATA_DIR, "tenants");
const masterSecret = process.env.WHATSAPP_STORAGE_KEY || "";

if (masterSecret.length < 32) {
  throw new Error("WHATSAPP_STORAGE_KEY must contain at least 32 characters.");
}

const masterKey = createHash("sha256").update(masterSecret, "utf8").digest();

function validateTenantId(value) {
  const id = String(value || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw new TypeError("Invalid authenticated tenant identifier.");
  }
  return id;
}

function validateRecordKey(value) {
  const key = String(value || "");
  if (!key || key.length > 500 || key.startsWith("/") || key.includes("\\")
    || key.split("/").some(part => !part || part === "." || part === "..")) {
    throw new TypeError("Invalid tenant storage key.");
  }
  return key;
}

function deriveTenantKey(tenantId) {
  return createHmac("sha256", masterKey)
    .update("NEXUS-WHATSAPP-TENANT-KEY:v1:", "utf8")
    .update(tenantId, "utf8")
    .digest();
}

function tenantDirectory(tenantId) {
  const tenantHash = createHash("sha256").update(tenantId, "utf8").digest("hex");
  return path.join(TENANT_DIR, tenantHash);
}

function recordPath(tenantId, key) {
  const encoded = Buffer.from(key, "utf8").toString("base64url");
  return path.join(tenantDirectory(tenantId), encoded + ".enc");
}

function encrypt(plain, tenantId, recordKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveTenantKey(tenantId), iv);
  cipher.setAAD(Buffer.from(tenantId + "\0" + recordKey, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from("NXT1"), iv, tag, encrypted]);
}

function decrypt(payload, tenantId, recordKey) {
  if (payload.length < 32 || payload.subarray(0, 4).toString("ascii") !== "NXT1") {
    throw new Error("Tenant encrypted record has an invalid format.");
  }
  const decipher = createDecipheriv("aes-256-gcm", deriveTenantKey(tenantId), payload.subarray(4, 16));
  decipher.setAAD(Buffer.from(tenantId + "\0" + recordKey, "utf8"));
  decipher.setAuthTag(payload.subarray(16, 32));
  return Buffer.concat([decipher.update(payload.subarray(32)), decipher.final()]);
}

/**
 * Create a storage view for one server-authenticated NEXUS user.
 * Never pass a user id supplied directly by the browser.
 * Existing legacy records are deliberately untouched.
 */
export function createTenantStore(authenticatedTenantId) {
  const tenantId = validateTenantId(authenticatedTenantId);

  async function ensureDirectory() {
    await mkdir(tenantDirectory(tenantId), { recursive: true, mode: 0o700 });
  }

  return Object.freeze({
    async read(key) {
      const safeKey = validateRecordKey(key);
      await ensureDirectory();
      try {
        const payload = await readFile(recordPath(tenantId, safeKey));
        return decrypt(payload, tenantId, safeKey);
      } catch (error) {
        if (error?.code === "ENOENT") return null;
        throw error;
      }
    },

    async write(key, value) {
      const safeKey = validateRecordKey(key);
      if (!(Buffer.isBuffer(value) || value instanceof Uint8Array || typeof value === "string")) {
        throw new TypeError("Tenant record value must be bytes or text.");
      }
      await ensureDirectory();
      const destination = recordPath(tenantId, safeKey);
      const temporary = destination + "." + randomBytes(8).toString("hex") + ".tmp";
      const payload = encrypt(Buffer.from(value), tenantId, safeKey);
      try {
        await writeFile(temporary, payload, { mode: 0o600, flag: "wx" });
        await rename(temporary, destination);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
    },

    async delete(key) {
      const safeKey = validateRecordKey(key);
      await ensureDirectory();
      try {
        await unlink(recordPath(tenantId, safeKey));
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    },

    async deletePrefix(prefix) {
      const safePrefix = validateRecordKey(prefix);
      await ensureDirectory();
      const files = await readdir(tenantDirectory(tenantId));
      for (const file of files) {
        if (!file.endsWith(".enc")) continue;
        let decoded;
        try { decoded = Buffer.from(file.slice(0, -4), "base64url").toString("utf8"); }
        catch { continue; }
        if (decoded === safePrefix || decoded.startsWith(safePrefix + "/")) {
          await unlink(path.join(tenantDirectory(tenantId), file)).catch(error => {
            if (error?.code !== "ENOENT") throw error;
          });
        }
      }
    }
  });
}
