import test from "node:test";
import assert from "node:assert/strict";
import { encryptRecord, decryptRecord } from "../src/whatsapp-crypto.js";

const secret = "test-only-secret-with-more-than-32-characters";

test("encrypted records round-trip", async () => {
  const input = new TextEncoder().encode("baileys credentials and signal keys");
  const encrypted = await encryptRecord(input, "creds", secret);
  const restored = await decryptRecord(encrypted, "creds", secret);
  assert.equal(new TextDecoder().decode(restored), "baileys credentials and signal keys");
  assert.notEqual(encrypted, new TextDecoder().decode(input));
});

test("encrypted records are bound to their record key", async () => {
  const encrypted = await encryptRecord(new TextEncoder().encode("secret"), "creds", secret);
  await assert.rejects(() => decryptRecord(encrypted, "keys/another-record", secret));
});

test("encrypted records reject tampering", async () => {
  const encrypted = JSON.parse(await encryptRecord(new TextEncoder().encode("secret"), "creds", secret));
  const bytes = Uint8Array.from(atob(encrypted.ciphertext), c => c.charCodeAt(0));
  bytes[0] ^= 1;
  encrypted.ciphertext = btoa(String.fromCharCode(...bytes));
  await assert.rejects(() => decryptRecord(JSON.stringify(encrypted), "creds", secret));
});

test("weak storage secrets are rejected", async () => {
  await assert.rejects(() => encryptRecord(new Uint8Array([1]), "creds", "short"));
});
