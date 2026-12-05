import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyTenantIdentity } from "../tenant-identity.js";

const secret = "test-identity-secret-that-is-long-enough-123";
const userId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";

function token(claimOverrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    sub: userId, sid: sessionId, aud: "nexus-whatsapp", scope: "whatsapp",
    iat: 1000, exp: 1045, ...claimOverrides
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(header + "." + payload).digest("base64url");
  return header + "." + payload + "." + signature;
}

test("accepts a valid short-lived identity and returns the authenticated tenant", () => {
  const identity = verifyTenantIdentity(token(), secret, 1010);
  assert.equal(identity.tenantId, userId);
  assert.equal(identity.sessionId, sessionId);
});

test("rejects a modified signature", () => {
  const signed = token();
  assert.throws(() => verifyTenantIdentity(signed.slice(0, -1) + "x", secret, 1010));
});

test("rejects wrong audience, wrong scope, and expired claims", () => {
  assert.throws(() => verifyTenantIdentity(token({ aud: "other" }), secret, 1010));
  assert.throws(() => verifyTenantIdentity(token({ scope: "admin" }), secret, 1010));
  assert.throws(() => verifyTenantIdentity(token(), secret, 1045));
});

test("rejects identities with an excessive lifetime or malformed tenant id", () => {
  assert.throws(() => verifyTenantIdentity(token({ exp: 1100 }), secret, 1010));
  assert.throws(() => verifyTenantIdentity(token({ sub: "not-a-user-id" }), secret, 1010));
});

test("requires a strong identity secret", () => {
  assert.throws(() => verifyTenantIdentity(token(), "short", 1010));
});
