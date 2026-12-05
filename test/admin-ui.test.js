import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";

const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");

test("admin page inline JavaScript parses successfully", () => {
  const start = html.lastIndexOf("<script>");
  const end = html.lastIndexOf("</script>");
  assert.ok(start >= 0 && end > start, "expected the inline admin script");
  new Script(html.slice(start + "<script>".length, end));
});

test("admin page never persists or sends the administrator secret", () => {
  assert.equal(html.includes("sessionStorage"), false);
  assert.equal(html.includes('"Authorization": "Bearer "'), false);
  assert.equal(html.includes("/api/admin/session"), true);
  assert.equal(html.includes("/api/admin/logout"), true);
});
