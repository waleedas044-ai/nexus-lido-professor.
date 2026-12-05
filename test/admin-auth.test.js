import test from "node:test";
import assert from "node:assert/strict";
import { getLoginAttemptState, recordLoginFailure, clearLoginFailures } from "../src/admin-auth.js";

function mockKV(initial = {}) {
  const values = new Map(Object.entries(initial));
  const writes = [];
  return {
    values,
    writes,
    async get(key) { return values.get(key) ?? null; },
    async put(key, value, options) { values.set(key, value); writes.push({ key, value, options }); },
    async delete(key) { values.delete(key); }
  };
}

test("login attempt keys are hashed and scoped to the requesting IP", async () => {
  const kv = mockKV();
  const request = new Request("https://example.test/api/admin/login", {
    method: "POST",
    headers: { "CF-Connecting-IP": "203.0.113.7" }
  });
  const state = await getLoginAttemptState(request, kv);

  assert.match(state.key, /^security:admin-login:[a-f0-9]{32}$/);
  assert.equal(state.key.includes("203.0.113.7"), false);
  assert.equal(state.attempts, 0);
  assert.equal(state.blocked, false);
});

test("failed attempts increment with a ten-minute expiry and block at eight", async () => {
  const kv = mockKV();
  const request = new Request("https://example.test/api/admin/login", {
    method: "POST",
    headers: { "CF-Connecting-IP": "203.0.113.8" }
  });
  let state = await getLoginAttemptState(request, kv);

  for (let i = 0; i < 8; i++) {
    await recordLoginFailure(kv, state.key, state.attempts);
    state = await getLoginAttemptState(request, kv);
  }

  assert.equal(state.attempts, 8);
  assert.equal(state.blocked, true);
  assert.equal(kv.writes.at(-1).options.expirationTtl, 600);
});

test("successful authentication can clear the failed-attempt counter", async () => {
  const kv = mockKV();
  const request = new Request("https://example.test/api/admin/login", {
    method: "POST",
    headers: { "CF-Connecting-IP": "203.0.113.9" }
  });
  const state = await getLoginAttemptState(request, kv);
  await recordLoginFailure(kv, state.key, state.attempts);
  await clearLoginFailures(kv, state.key);

  const after = await getLoginAttemptState(request, kv);
  assert.equal(after.attempts, 0);
  assert.equal(after.blocked, false);
});

import { createAdminSession, isAdminSession, revokeAdminSession, adminSessionCookie, clearAdminSessionCookie } from "../src/admin-auth.js";

test("admin session is random, HttpOnly, Secure, SameSite Strict, and stored by hash", async () => {
  const kv = mockKV();
  const token = await createAdminSession(kv);
  const cookie = adminSessionCookie(token);
  const request = new Request("https://example.test/api/admin/session", {
    headers: { Cookie: cookie.split(";")[0] }
  });

  assert.match(token, /^[a-f0-9]{64}$/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal(await isAdminSession(request, kv), true);
  assert.equal([...kv.values.keys()].some(key => key.includes(token)), false);
});

test("admin session can be revoked and browser cookie cleared", async () => {
  const kv = mockKV();
  const token = await createAdminSession(kv);
  const request = new Request("https://example.test/api/admin/session", {
    headers: { Cookie: "lido_admin_session=" + token }
  });

  await revokeAdminSession(request, kv);
  assert.equal(await isAdminSession(request, kv), false);
  assert.match(clearAdminSessionCookie(), /Max-Age=0/);
});
