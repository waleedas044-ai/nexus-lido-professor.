import test from "node:test";
import assert from "node:assert/strict";
import { handleHealth } from "../src/health.js";

const healthyEnv = () => ({
  ASSETS: { fetch() {} },
  ADMIN_KV: { get() {} },
  GEMINI_API_KEY: "test-secret-value",
  AI: { run() {} }
});

test("returns 200 when core service dependencies are configured", async () => {
  const response = handleHealth(new Request("https://example.test/api/health"), healthyEnv());
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.service, "NEXUS LIDO PROFESSOR");
  assert.equal(body.checks.staticAssets, true);
  assert.equal(body.checks.adminStorage, true);
  assert.equal(body.checks.chatProviderConfigured, true);
  assert.equal(body.checks.imageAIConfigured, true);
  assert.ok(Number.isFinite(Date.parse(body.checkedAt)));
});

test("returns 503 when a core dependency is missing", async () => {
  const env = healthyEnv();
  delete env.GEMINI_API_KEY;

  const response = handleHealth(new Request("https://example.test/api/health"), env);
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.status, "degraded");
  assert.equal(body.checks.chatProviderConfigured, false);
});

test("does not expose provider secrets in the response", async () => {
  const secret = "never-return-this-secret";
  const env = healthyEnv();
  env.GEMINI_API_KEY = secret;

  const response = handleHealth(new Request("https://example.test/api/health"), env);
  const text = await response.text();

  assert.equal(text.includes(secret), false);
});

test("rejects methods other than GET", async () => {
  const response = handleHealth(
    new Request("https://example.test/api/health", { method: "POST" }),
    healthyEnv()
  );

  assert.equal(response.status, 405);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("reports image AI as unavailable without marking core chat readiness down", async () => {
  const env = healthyEnv();
  delete env.AI;

  const response = handleHealth(new Request("https://example.test/api/health"), env);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.checks.imageAIConfigured, false);
});
