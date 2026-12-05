import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";

const root = await mkdtemp(path.join(os.tmpdir(), "nexus-tenant-router-"));
const secret = "test-only-identity-secret-with-more-than-32-characters";
process.env.DATA_DIR = root;
process.env.WHATSAPP_STORAGE_KEY = "test-only-storage-secret-not-for-production-123456";
process.env.WHATSAPP_IDENTITY_SECRET = secret;
const { createTenantRouter } = await import("../tenant-router.js");
const app = express();
app.use(express.json());
app.use("/", createTenantRouter());
const server = createServer(app);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const base = `http://127.0.0.1:${address.port}`;
const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";

function signedIdentity(sub) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub, sid: "33333333-3333-4333-8333-333333333333", aud: "nexus-whatsapp", scope: "whatsapp", iat: now, exp: now + 45 })).toString("base64url");
  const signature = createHmac("sha256", secret).update(header + "." + payload).digest("base64url");
  return `${header}.${payload}.${signature}`;
}
async function request(user, path, method, body) {
  return fetch(base + path, { method, headers: { "x-nexus-identity": signedIdentity(user), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
}

test("signed NEXUS users see only their own reply rules", async () => {
  const put = await request(alice, "/replies", "PUT", { rules: [{ id: "a1", trigger: "hello", reply: "Alice reply" }] });
  assert.equal(put.status, 200);
  const aliceRead = await request(alice, "/replies", "GET");
  const bobRead = await request(bob, "/replies", "GET");
  assert.deepEqual((await aliceRead.json()).rules.map(x => x.reply), ["Alice reply"]);
  assert.deepEqual((await bobRead.json()).rules, []);
});

test("rejects requests without a signed tenant identity", async () => {
  const response = await fetch(base + "/status");
  assert.equal(response.status, 401);
});

test.after(async () => {
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});
