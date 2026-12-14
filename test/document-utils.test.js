import test from "node:test";
import assert from "node:assert/strict";
import { parsePageRange, formatBytes } from "../public/document-utils.js";
test("parses inclusive ranges and returns unique ascending page indexes", () => {
 assert.deepEqual(parsePageRange("1-3,5,3,7-8",8),[0,1,2,4,6,7]);
});
test("rejects empty and malformed page ranges", () => {
 assert.throws(()=>parsePageRange("",10),/اكتب نطاق/);
 assert.throws(()=>parsePageRange("1,,3",10),/فارغ/);
 assert.throws(()=>parsePageRange("1-x",10),/صيغة/);
});
test("rejects out-of-bounds and reversed ranges", () => {
 assert.throws(()=>parsePageRange("0",10),/خارج/);
 assert.throws(()=>parsePageRange("8-4",10),/خارج/);
 assert.throws(()=>parsePageRange("11",10),/خارج/);
});
test("formats byte sizes", () => {
 assert.equal(formatBytes(0),"0 بايت");
 assert.equal(formatBytes(1024),"1.0 KB");
 assert.equal(formatBytes(1048576),"1.0 MB");
});

import { getRemainingPageIndexes } from "../public/document-utils.js";
test("plans page deletion without changing the original page indexes", () => {
 assert.deepEqual(getRemainingPageIndexes("2,4-5",6),[0,2,5]);
});
test("refuses to delete every page", () => {
 assert.throws(()=>getRemainingPageIndexes("1-3",3),/اترك صفحة واحدة/);
});
