import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");

test("admin page inline JavaScript parses successfully", () => {
  const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)]
    .map(match => match[1])
    .filter(source => source.trim());

  assert.ok(scripts.length > 0, "expected at least one inline script");
  for (const source of scripts) new Script(source);
});

test("admin page never persists or sends the administrator secret", () => {
  assert.doesNotMatch(html, /sessionStorage/);
  assert.doesNotMatch(html, /Authorization\\s*:\\s*["\\x27]Bearer/i);
  assert.match(html, /\\/api\\/admin\\/session/);
  assert.match(html, /\\/api\\/admin\\/logout/);
});
