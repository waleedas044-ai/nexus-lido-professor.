import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = await mkdtemp(path.join(os.tmpdir(), "nexus-manager-test-"));
process.env.DATA_DIR = root;
process.env.WHATSAPP_STORAGE_KEY = "test-only-master-key-not-for-production-123456";
const { TenantWhatsAppManager } = await import("../tenant-whatsapp-manager.js");

test("status checks do not allocate tenant sessions", () => {
  const manager = new TenantWhatsAppManager({ maxSessions: 2 });
  assert.equal(manager.status("alice").connection, "disconnected");
  assert.deepEqual(manager.tenantIds(), []);
});

test("manager keeps independent stores without allocating sockets", () => {
  const manager = new TenantWhatsAppManager({ maxSessions: 2 });
  const aliceStore = manager.storeFor("alice");
  const bobStore = manager.storeFor("bob");
  assert.notEqual(aliceStore, bobStore);
  assert.deepEqual(manager.tenantIds(), []);
});

test("manager rejects untrusted or malformed tenant identifiers", () => {
  const manager = new TenantWhatsAppManager();
  assert.throws(() => manager.status("../alice"), /Invalid authenticated tenant id/);
  assert.throws(() => manager.status(""), /Invalid authenticated tenant id/);
});

test("each socket processes only its own tenant reply rules", async () => {
  class FakeSocket {
    constructor() { this.ev = new EventEmitter(); this.sent = []; this.user = { id: "fake-whatsapp-user" }; }
    sendMessage(jid, payload) { this.sent.push({ jid, payload }); return Promise.resolve({}); }
    end() {}
    logout() { return Promise.resolve(); }
  }
  const sockets = [];
  const manager = new TenantWhatsAppManager({
    maxSessions: 2,
    socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); queueMicrotask(() => socket.ev.emit("connection.update", { connection: "open" })); return socket; },
    qrRenderer: async () => "data:image/png;base64,ZmFrZQ=="
  });
  await manager.storeFor("alice").write("studio/replies/rules", Buffer.from(JSON.stringify([{ id: "a", trigger: "hello", reply: "Alice only" }])));
  await manager.storeFor("bob").write("studio/replies/rules", Buffer.from(JSON.stringify([{ id: "b", trigger: "hello", reply: "Bob only" }])));
  await manager.connect("alice");
  await manager.connect("bob");
  const incoming = (id) => ({ key: { id, remoteJid: "12345@s.whatsapp.net", fromMe: false }, message: { conversation: "hello" } });
  sockets[0].ev.emit("messages.upsert", { type: "notify", messages: [incoming("alice-message")] });
  sockets[1].ev.emit("messages.upsert", { type: "notify", messages: [incoming("bob-message")] });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(sockets[0].sent.map(x => x.payload.text), ["Alice only"]);
  assert.deepEqual(sockets[1].sent.map(x => x.payload.text), ["Bob only"]);
  await manager.disconnect("alice");
  await manager.disconnect("bob");
});

test.after(async () => { await rm(root, { recursive: true, force: true }); });
