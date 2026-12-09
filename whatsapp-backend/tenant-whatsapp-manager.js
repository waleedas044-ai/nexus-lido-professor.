import makeWASocket, { DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { createTenantPersistentAuthState, createTenantWhatsAppStore } from "./tenant-auth-store.js";
import { createTenantStore } from "./tenant-store.js";

const TENANT_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_RULES = 100;
const DEDUPE_TTL_MS = 5 * 60 * 1000;
const SEND_QUEUE_LIMIT = 100;
const SEND_MIN_GAP_MS = 1200;
const REPLY_COOLDOWN_MS = 30 * 1000;
const RECONNECT_BASE_MS = 3000;
const RECONNECT_MAX_MS = 5 * 60 * 1000;
const REGISTRY_STORE = createTenantStore("nexus-whatsapp-registry");
let registryQueue = Promise.resolve();

function updateRegistry(mutator) {
  registryQueue = registryQueue.catch(() => {}).then(async () => {
    const raw = await REGISTRY_STORE.read("tenants/active");
    let ids = [];
    if (raw) { try { ids = JSON.parse(raw.toString("utf8")); } catch { throw new Error("Tenant registry is corrupted."); } }
    if (!Array.isArray(ids)) throw new Error("Tenant registry has an invalid format.");
    const next = mutator([...new Set(ids.filter(id => typeof id === "string" && TENANT_PATTERN.test(id)))]);
    await REGISTRY_STORE.write("tenants/active", Buffer.from(JSON.stringify([...new Set(next)])));
  });
  return registryQueue;
}

function normalizeMatchText(value) {
  return String(value || "").toLocaleLowerCase("ar").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ـ/g, "").trim();
}

function extractIncomingText(message) {
  let current = message;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current.conversation === "string") return current.conversation;
    if (typeof current.extendedTextMessage?.text === "string") return current.extendedTextMessage.text;
    current = current.ephemeralMessage?.message || current.deviceSentMessage?.message ||
      current.viewOnceMessage?.message || current.viewOnceMessageV2?.message || current.viewOnceMessageV2Extension?.message;
  }
  return "";
}

/** Each authenticated NEXUS account owns a separate socket, auth store, reply rules, and reconnect timer. */
export class TenantWhatsAppManager {
  #sessions = new Map();
  #maxSessions;
  #socketFactory;
  #qrRenderer;

  constructor({ maxSessions = 100, socketFactory = makeWASocket, qrRenderer = (value, options) => QRCode.toDataURL(value, options) } = {}) {
    this.#maxSessions = Math.max(1, Math.min(1000, Number(maxSessions) || 100));
    this.#socketFactory = socketFactory;
    this.#qrRenderer = qrRenderer;
  }

  #tenant(id, create = true) {
    const tenantId = String(id || "");
    if (!TENANT_PATTERN.test(tenantId)) throw new TypeError("Invalid authenticated tenant id.");
    let session = this.#sessions.get(tenantId);
    if (!session && create) {
      if (this.#sessions.size >= this.#maxSessions) throw new Error("WhatsApp session capacity reached.");
      session = { tenantId, socket: null, connecting: null, generation: 0, status: "disconnected",
        qrDataUrl: null, connectedAt: null, lastError: null, reconnectTimer: null,
        recentMessageIds: new Map(), replyCooldown: new Map(), sendTail: Promise.resolve(), sendQueueSize: 0, lastSendAt: 0, reconnectAttempts: 0, store: createTenantWhatsAppStore(tenantId) };
      this.#sessions.set(tenantId, session);
    }
    return session || null;
  }

  status(tenantId) {
    const s = this.#tenant(tenantId, false);
    if (!s) return { connection: "disconnected", qrDataUrl: null, connectedAt: null, lastError: null, whatsappConnected: false };
    return { connection: s.status, qrDataUrl: s.qrDataUrl, connectedAt: s.connectedAt, lastError: s.lastError, whatsappConnected: s.status === "connected", sendQueueSize: s.sendQueueSize };
  }

  #enqueueSend(s, task) {
    if (s.sendQueueSize >= SEND_QUEUE_LIMIT) return Promise.reject(new Error("send_queue_full"));
    s.sendQueueSize += 1;
    const run = s.sendTail.catch(() => {}).then(async () => {
      const wait = Math.max(0, SEND_MIN_GAP_MS - (Date.now() - s.lastSendAt));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      const result = await task();
      s.lastSendAt = Date.now();
      return result;
    });
    s.sendTail = run.then(() => undefined, () => undefined).finally(() => { s.sendQueueSize = Math.max(0, s.sendQueueSize - 1); });
    return run;
  }

  async setProfilePicture(tenantId, image) {
    const s = this.#tenant(tenantId, false);
    if (!s?.socket || s.status !== "connected" || !s.socket.user?.id) throw new Error("tenant_not_connected");
    const socket = s.socket;
    return this.#enqueueSend(s, async () => {
      if (s.socket !== socket || s.status !== "connected") throw new Error("tenant_not_connected");
      await socket.updateProfilePicture(socket.user.id, image);
    });
  }

  async #handleIncomingMessage(s, socket, message, generation) {
    try {
      const key = message?.key;
      if (!key || key.fromMe || !key.id) return;
      const jid = typeof key.remoteJid === "string" ? key.remoteJid : "";
      if (!jid || jid === "status@broadcast" || jid.endsWith("@g.us") || jid.endsWith("@broadcast") || jid.endsWith("@newsletter")) return;
      if (!jid.endsWith("@s.whatsapp.net") && !jid.endsWith("@lid")) return;
      const now = Date.now();
      for (const [id, seenAt] of s.recentMessageIds) if (now - seenAt > DEDUPE_TTL_MS) s.recentMessageIds.delete(id);
      if (s.recentMessageIds.has(key.id)) return;
      s.recentMessageIds.set(key.id, now);
      if (s.recentMessageIds.size > 2000) s.recentMessageIds.delete(s.recentMessageIds.keys().next().value);
      const text = extractIncomingText(message.message);
      if (!text || text.length > 5000 || generation !== s.generation || s.socket !== socket) return;
      const stored = await s.store.read("studio/replies/rules");
      if (!stored) return;
      const rules = JSON.parse(stored.toString("utf8"));
      if (!Array.isArray(rules) || rules.length > MAX_RULES) return;
      const normalized = normalizeMatchText(text);
      const match = rules.find(rule => {
        const trigger = normalizeMatchText(rule?.trigger);
        return trigger && typeof rule.reply === "string" && trigger.length <= 120 && normalized.includes(trigger);
      });
      if (match && generation === s.generation && s.socket === socket && s.status === "connected") {
        await socket.sendMessage(jid, { text: match.reply.slice(0, 1000) });
      }
    } catch {
      // Do not log message bodies, sender identifiers, or decrypted tenant data.
    }
  }

  async connect(tenantId) {
    const s = this.#tenant(tenantId);
    if (s.connecting) return s.connecting;
    if (s.socket && s.status !== "disconnected") return this.status(tenantId);
    if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
    const generation = ++s.generation;
    s.connecting = (async () => {
      s.status = "connecting"; s.qrDataUrl = null; s.lastError = null;
      await updateRegistry(ids => [...ids, s.tenantId]);
      await s.store.write("whatsapp/auto-connect", "1");
      const auth = await createTenantPersistentAuthState(s.tenantId);
      const logger = { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
      const socket = this.#socketFactory({ auth: auth.state, logger, syncFullHistory: false, markOnlineOnConnect: false, shouldSyncHistoryMessage: () => false });
      if (generation !== s.generation) { socket.end(new Error("Stale tenant socket generation.")); return this.status(tenantId); }
      s.socket = socket;
      socket.ev.on("creds.update", () => { auth.saveCreds().catch(() => { if (generation === s.generation) s.lastError = "تعذّر حفظ بيانات الجلسة المشفّرة."; }); });
      socket.ev.on("messages.upsert", update => {
        if (update?.type !== "notify" || !Array.isArray(update.messages)) return;
        for (const message of update.messages) void this.#handleIncomingMessage(s, socket, message, generation);
      });
      socket.ev.on("connection.update", async update => {
        if (generation !== s.generation) return;
        if (update.qr) {
          try { s.qrDataUrl = await this.#qrRenderer(update.qr, { errorCorrectionLevel: "M", margin: 2, width: 280 }); s.status = "qr"; }
          catch { s.lastError = "تعذّر تجهيز رمز QR."; }
        }
        if (update.connection === "open") { s.reconnectAttempts = 0; s.status = "connected"; s.qrDataUrl = null; s.connectedAt = new Date().toISOString(); s.lastError = null; }
        if (update.connection === "close") {
          const code = update.lastDisconnect?.error?.output?.statusCode;
          s.status = "disconnected"; s.qrDataUrl = null; s.socket = null;
          if (code === DisconnectReason.loggedOut) {
            await s.store.delete("whatsapp/auto-connect").catch(() => {});
            await updateRegistry(ids => ids.filter(id => id !== s.tenantId)).catch(() => {});
            s.lastError = "تم إلغاء ربط الجهاز من واتساب. ابدأ الربط من جديد.";
          } else {
            s.lastError = "انقطع الاتصال. ستتم محاولة استعادة جلسة هذا الحساب.";
            this.#scheduleReconnect(s, generation);
          }
        }
      });
      return this.status(tenantId);
    })().catch(error => {
      if (generation === s.generation) { s.status = "disconnected"; s.lastError = "تعذّر بدء جلسة واتساب لهذا الحساب."; }
      throw error;
    }).finally(() => { if (generation === s.generation) s.connecting = null; });
    return s.connecting;
  }

  #scheduleReconnect(s, generation) {
    if (s.reconnectTimer || generation !== s.generation) return;
    const delay = Math.min(RECONNECT_BASE_MS * (2 ** Math.min(s.reconnectAttempts, 7)), RECONNECT_MAX_MS);\n    s.reconnectAttempts += 1;\n    s.reconnectTimer = setTimeout(async () => {
      s.reconnectTimer = null;
      if (generation !== s.generation || s.socket || s.status === "connected") return;
      const enabled = await s.store.read("whatsapp/auto-connect").catch(() => null);
      if (enabled?.toString("utf8") === "1") { try { await this.connect(s.tenantId); } catch { /* next explicit connect can retry */ } }
    }, delay);
    s.reconnectTimer.unref?.();
  }

  async disconnect(tenantId) {
    const s = this.#tenant(tenantId);
    ++s.generation;
    if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
    const socket = s.socket; s.socket = null; s.connecting = null; s.status = "disconnected"; s.qrDataUrl = null; s.lastError = null;
    if (socket) socket.end(new Error("This tenant requested disconnect."));
    this.#sessions.delete(s.tenantId);
    const results = await Promise.allSettled([s.store.delete("whatsapp/auto-connect"), updateRegistry(ids => ids.filter(id => id !== s.tenantId))]);
    if (results.some(result => result.status === "rejected")) throw new Error("Could not persist tenant disconnect preference.");
    return this.status(tenantId);
  }

  async logout(tenantId) {
    const s = this.#tenant(tenantId);
    ++s.generation;
    if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
    const socket = s.socket; s.socket = null; s.connecting = null; s.status = "disconnected"; s.qrDataUrl = null; s.connectedAt = null;
    if (socket) { try { await socket.logout(); } catch { socket.end(); } }
    let authError = null;
    try { const auth = await createTenantPersistentAuthState(s.tenantId); await auth.clear(); } catch (error) { authError = error; }
    const results = await Promise.allSettled([s.store.delete("whatsapp/auto-connect"), updateRegistry(ids => ids.filter(id => id !== s.tenantId))]);
    this.#sessions.delete(s.tenantId);
    if (authError || results.some(result => result.status === "rejected")) throw new Error("Could not fully clear this tenant WhatsApp session.");
    return this.status(tenantId);
  }
  async restoreSessions() {
    await registryQueue;
    const raw = await REGISTRY_STORE.read("tenants/active");
    if (!raw) return { restored: 0 };
    const ids = JSON.parse(raw.toString("utf8"));
    if (!Array.isArray(ids)) throw new Error("Tenant registry has an invalid format.");
    let restored = 0;
    for (const id of ids.slice(0, this.#maxSessions)) {
      if (typeof id !== "string" || !TENANT_PATTERN.test(id)) continue;
      const store = createTenantWhatsAppStore(id);
      const enabled = await store.read("whatsapp/auto-connect");
      if (enabled?.toString("utf8") !== "1") continue;
      try { await this.connect(id); restored += 1; } catch { /* Keep this tenant isolated; the next reconnect or manual connect can retry. */ }
    }
    return { restored };
  }

  socketFor(tenantId) { return this.#tenant(tenantId, false)?.socket || null; }
  storeFor(tenantId) {
    const id = String(tenantId || "");
    if (!TENANT_PATTERN.test(id)) throw new TypeError("Invalid authenticated tenant id.");
    return this.#tenant(id, false)?.store || createTenantWhatsAppStore(id);
  }
  tenantIds() { return [...this.#sessions.keys()]; }
}
