import test from "node:test";
import assert from "node:assert/strict";
import { TenantWhatsAppManager } from "../tenant-whatsapp-manager.js";

test("manager keeps independent in-memory session records per tenant", () => {
  const manager = new TenantWhatsAppManager({ maxSessions: 2 });
  assert.equal(manager.status("alice").connection, "disconnected");
  assert.equal(manager.status("bob").connection, "disconnected");
  assert.deepEqual(manager.tenantIds().sort(), ["alice", "bob"]);
  assert.notEqual(manager.storeFor("alice"), manager.storeFor("bob"));
});

test("manager rejects untrusted or malformed tenant identifiers", () => {
  const manager = new TenantWhatsAppManager();
  assert.throws(() => manager.status("../alice"), /Invalid authenticated tenant id/);
  assert.throws(() => manager.status(""), /Invalid authenticated tenant id/);
});

test("manager enforces bounded session allocation", () => {
  const manager = new TenantWhatsAppManager({ maxSessions: 1 });
  manager.status("alice");
  assert.throws(() => manager.status("bob"), /capacity reached/);
});
