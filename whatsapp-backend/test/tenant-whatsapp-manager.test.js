import test from "node:test";
import assert from "node:assert/strict";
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

test("manager keeps independent stores and session records per tenant", () => {
  const manager = new TenantWhatsAppManager({ maxSessions: 2 });
  const aliceStore = manager.storeFor("alice");
  const bobStore = manager.storeFor("bob");
  assert.equal(manager.status("alice").connection, "disconnected");
  assert.equal(manager.status("bob").connection, "disconnected");
  assert.deepEqual(manager.tenantIds().sort(), ["alice", "bob"]);
  assert.notEqual(aliceStore, bobStore);
});

test("manager rejects untrusted or malformed tenant identifiers", () => {
  const manager = new TenantWhatsAppManager();
  assert.throws(() => manager.status("../alice"), /Invalid authenticated tenant id/);
  assert.throws(() => manager.status(""), /Invalid authenticated tenant id/);
});

test("manager enforces bounded session allocation", () => {
  const manager = new TenantWhatsAppManager({ maxSessions: 1 });
  manager.storeFor("alice");
  assert.throws(() => manager.storeFor("bob"), /capacity reached/);
});

test.after(async () => { await rm(root, { recursive: true, force: true }); });
