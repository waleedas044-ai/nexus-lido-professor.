import makeWASocket, { DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { createTenantPersistentAuthState, createTenantWhatsAppStore } from "./tenant-auth-store.js";

const TENANT_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * In-process per-tenant Baileys socket manager.
 * The tenant id MUST come from a verified Worker-signed identity, never request JSON.
 * Persistent auth and all Studio records are encrypted and tenant-scoped.
 */
export class TenantWhatsAppManager {
  #sessions = new Map();
  #maxSessions;

  constructor({ maxSessions = 100 } = {}) {
    this.#maxSessions = Math.max(1, Math.min(1000, Number(maxSessions) || 100));
  }

  #tenant(id) {
    const tenantId = String(id || "");
    if (!TENANT_PATTERN.test(tenantId)) throw new TypeError("Invalid authenticated tenant id.");
    let session = this.#sessions.get(tenantId);
    if (!session) {
      if (this.#sessions.size >= this.#maxSessions) {
        throw new Error("WhatsApp session capacity reached.");
      }
      session = {
        tenantId,
        socket: null,
        connecting: null,
        generation: 0,
        status: "disconnected",
        qrDataUrl: null,
        connectedAt: null,
        lastError: null,
        store: createTenantWhatsAppStore(tenantId)
      };
      this.#sessions.set(tenantId, session);
    }
    return session;
  }

  status(tenantId) {
    const s = this.#tenant(tenantId);
    return {
      connection: s.status,
      qrDataUrl: s.qrDataUrl,
      connectedAt: s.connectedAt,
      lastError: s.lastError,
      whatsappConnected: s.status === "connected"
    };
  }

  async connect(tenantId) {
    const s = this.#tenant(tenantId);
    if (s.connecting) return s.connecting;
    if (s.socket && s.status !== "disconnected") return this.status(tenantId);
    const generation = ++s.generation;
    s.connecting = (async () => {
      s.status = "connecting";
      s.qrDataUrl = null;
      s.lastError = null;
      const auth = await createTenantPersistentAuthState(s.tenantId);
      const logger = { level: "silent", child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
      const socket = makeWASocket({
        auth: auth.state,
        logger,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        shouldSyncHistoryMessage: () => false
      });
      if (generation !== s.generation) {
        socket.end(new Error("Stale tenant socket generation."));
        return this.status(tenantId);
      }
      s.socket = socket;
      socket.ev.on("creds.update", () => {
        auth.saveCreds().catch(() => { if (generation === s.generation) s.lastError = "Failed to persist encrypted WhatsApp credentials."; });
      });
      socket.ev.on("connection.update", async update => {
        if (generation !== s.generation) return;
        if (update.qr) {
          try {
            s.qrDataUrl = await QRCode.toDataURL(update.qr, { errorCorrectionLevel: "M", margin: 2, width: 280 });
            s.status = "qr";
          } catch {
            s.lastError = "Could not prepare WhatsApp QR.";
          }
        }
        if (update.connection === "open") {
          s.status = "connected";
          s.qrDataUrl = null;
          s.connectedAt = new Date().toISOString();
          s.lastError = null;
        }
        if (update.connection === "close") {
          const code = update.lastDisconnect?.error?.output?.statusCode;
          s.status = "disconnected";
          s.qrDataUrl = null;
          s.socket = null;
          if (code === DisconnectReason.loggedOut) {
            s.lastError = "WhatsApp device was unlinked. Connect again to create a new QR.";
          } else {
            s.lastError = "WhatsApp disconnected. Reconnect this account to continue.";
          }
        }
      });
      return this.status(tenantId);
    })().catch(error => {
      if (generation === s.generation) {
        s.status = "disconnected";
        s.lastError = "Could not start this WhatsApp session.";
      }
      throw error;
    }).finally(() => {
      if (generation === s.generation) s.connecting = null;
    });
    return s.connecting;
  }

  async disconnect(tenantId) {
    const s = this.#tenant(tenantId);
    ++s.generation;
    const socket = s.socket;
    s.socket = null;
    s.connecting = null;
    s.status = "disconnected";
    s.qrDataUrl = null;
    s.lastError = null;
    if (socket) socket.end(new Error("This tenant requested disconnect."));
    return this.status(tenantId);
  }

  async logout(tenantId) {
    const s = this.#tenant(tenantId);
    ++s.generation;
    const socket = s.socket;
    s.socket = null;
    s.connecting = null;
    s.status = "disconnected";
    s.qrDataUrl = null;
    s.connectedAt = null;
    if (socket) {
      try { await socket.logout(); } catch { socket.end(); }
    }
    // Auth data is namespaced under this tenant. Never touch another tenant's files.
    const auth = await createTenantPersistentAuthState(s.tenantId);
    await auth.clear();
    return this.status(tenantId);
  }

  socketFor(tenantId) {
    return this.#tenant(tenantId).socket;
  }

  storeFor(tenantId) {
    return this.#tenant(tenantId).store;
  }

  tenantIds() {
    return [...this.#sessions.keys()];
  }
}
