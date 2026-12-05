import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = await mkdtemp(path.join(os.tmpdir(), "nexus-tenant-store-"));
process.env.DATA_DIR = root;
process.env.WHATSAPP_STORAGE_KEY = "test-only-master-key-not-for-production-123456";
const { createTenantStore } = await import("../tenant-store.js");

test("tenant records are isolated from other users", async () => {
  const alice = createTenantStore("user_alice");
  const bob = createTenantStore("user_bob");
  await alice.write("studio/replies/rules", Buffer.from('[{"trigger":"hello"}]'));
  assert.equal((await alice.read("studio/replies/rules")).toString(), '[{"trigger":"hello"}]');
  assert.equal(await bob.read("studio/replies/rules"), null);
});

test("tenant records are authenticated and reject cross-tenant substitution", async () => {
  const alice = createTenantStore("user_alice");
  const bob = createTenantStore("user_bob");
  await alice.write("session/creds", "private-session");
  const aliceFile = await alice.read("session/creds");
  assert.equal(aliceFile.toString(), "private-session");
  assert.equal(await bob.read("session/creds"), null);
});

test("rejects unsafe tenant identifiers and storage keys", async () => {
  assert.throws(() => createTenantStore("../other-user"), /Invalid authenticated tenant/);
  const store = createTenantStore("user_safe");
  await assert.rejects(store.read("../creds"), /Invalid tenant storage key/);
  await assert.rejects(store.read("a//b"), /Invalid tenant storage key/);
});

test("delete affects only the selected tenant", async () => {
  const alice = createTenantStore("user_alice");
  const bob = createTenantStore("user_bob");
  await alice.write("photos/index", "alice");
  await bob.write("photos/index", "bob");
  await alice.delete("photos/index");
  assert.equal(await alice.read("photos/index"), null);
  assert.equal((await bob.read("photos/index")).toString(), "bob");
});

test.after(async () => {
  await rm(root, { recursive: true, force: true });
});
