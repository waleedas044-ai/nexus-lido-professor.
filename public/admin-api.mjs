/* ============================================================
   Professor Lido — Admin API (Cloudflare Worker module)
   ------------------------------------------------------------
   Bindings المطلوبة:
     - KV namespace  : LIDO_KV   (أو غيّر الدالة kv() بالأسفل لاسم الـ binding عندك)
     - Secret        : ADMIN_TOKEN
     - Secret (اختياري): GEMINI_API_KEY
   الاستخدام داخل الـ Worker الحالي:
     import { handleApi, isBlocked, bumpChat, getSettings } from "./admin-api.mjs";
     const r = await handleApi(request, env, ctx); if (r) return r;
   وفي مسار الشات استدعِ:  if (await isBlocked(request, env)) return 403;  ثم  await bumpChat(env);
   ============================================================ */

import { isAdminSession, createAdminSession, adminSessionCookie } from "../src/admin-auth.js";

const kv = env => env.ADMIN_KV || env.LIDO_KV || env.KV || env.SETTINGS_KV;

const DEFAULTS = {
  siteTitle: "Professor Lido | وليد أشرف",
  description: "",
  announcement: "",
  maxOutputTokens: 500,
  maintenance: false,
  featureChat: true, featureStudio: true, featureFiles: true, featureCode: true
};
const BOOLS = ["maintenance", "featureChat", "featureStudio", "featureFiles", "featureCode"];

const SCHEMAS = {
  pages: {
    title: { max: 120, req: 1 }, slug: { max: 80, req: 1, slug: 1 }, image: { max: 300, img: 1 },
    content: { max: 60000 }, publishAt: { max: 30, iso: 1 }, published: { bool: 1 }
  },
  branches: {
    name: { max: 100, req: 1 }, city: { max: 80 }, address: { max: 300 }, phone: { max: 40 },
    hours: { max: 120 }, mapUrl: { max: 300, url: 1 }, image: { max: 300, img: 1 }, published: { bool: 1 }
  },
  posts: {
    title: { max: 140, req: 1 }, category: { max: 60 }, excerpt: { max: 300 }, image: { max: 300, img: 1 },
    content: { max: 60000 }, date: { max: 10, date: 1 }, publishAt: { max: 30, iso: 1 }, pinned: { bool: 1 }, published: { bool: 1 }
  }
};
const MAX_ITEMS = 500;
const MAX_IMG_BYTES = 900 * 1024;
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;
const MEDIA_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/webm": "webm", "video/ogg": "ogv" };
const VISITOR_TTL = 60 * 86400;
const LOGIN_TTL = 90 * 86400;

/* ---------------- helpers ---------------- */
const SEC_HEADERS = {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY"
};
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...SEC_HEADERS, ...extra } });
const fail = (msg, status = 400) => json({ error: msg }, status);

const clientIp = req => req.headers.get("CF-Connecting-IP") || (req.headers.get("X-Forwarded-For") || "").split(",")[0].trim() || "0.0.0.0";
const rid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
const today = (off = 0) => new Date(Date.now() - off * 86400000).toISOString().slice(0, 10);
const clip = (s, n) => String(s ?? "").slice(0, n);
/* مفاتيح مرتبة من الأحدث للأقدم عند list() */
const revStamp = () => String(9999999999999 - Date.now()).padStart(13, "0");

function safeEqual(a, b) {
  a = String(a || ""); b = String(b || "");
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

async function readJson(req, maxBytes = 2_000_000) {
  const len = +req.headers.get("content-length") || 0;
  if (len > maxBytes) throw Object.assign(Error("الطلب كبير جدًا"), { status: 413 });
  const text = await req.text();
  if (text.length > maxBytes) throw Object.assign(Error("الطلب كبير جدًا"), { status: 413 });
  try { return JSON.parse(text || "{}"); } catch { throw Object.assign(Error("JSON غير صالح"), { status: 400 }); }
}

function parseUA(ua = "") {
  let os = "Unknown";
  if (/Windows NT 10/i.test(ua)) os = "Windows 10/11";
  else if (/Windows NT 6\.3/i.test(ua)) os = "Windows 8.1";
  else if (/Windows NT 6\.1/i.test(ua)) os = "Windows 7";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Android ([\d.]+)/i.test(ua)) os = "Android " + RegExp.$1.split(".")[0];
  else if (/(iPhone|iPad|iPod).*OS ([\d_]+)/i.test(ua)) os = "iOS " + RegExp.$2.split("_")[0];
  else if (/Mac OS X/i.test(ua)) os = "macOS";
  else if (/CrOS/i.test(ua)) os = "ChromeOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  let br = "Other";
  if (/Edg\//i.test(ua)) br = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) br = "Opera";
  else if (/SamsungBrowser/i.test(ua)) br = "Samsung";
  else if (/Firefox\//i.test(ua)) br = "Firefox";
  else if (/Chrome\//i.test(ua)) br = "Chrome";
  else if (/Safari\//i.test(ua)) br = "Safari";
  else if (/bot|crawl|spider|curl|python|wget/i.test(ua)) br = "Bot";
  const dev = /iPad|Tablet/i.test(ua) ? "tablet" : /Mobi|iPhone|Android/i.test(ua) ? "mobile" : "desktop";
  return { os, br, dev };
}

function visitorRecord(req, body = {}) {
  const ua = req.headers.get("User-Agent") || "";
  const p = parseUA(ua), cf = req.cf || {};
  return {
    t: Date.now(), ip: clientIp(req), ...p,
    cc: clip(cf.country || req.headers.get("CF-IPCountry") || "", 3),
    city: clip(cf.city || "", 40),
    fp: /^[a-z0-9]{3,32}$/i.test(body.fp || "") ? body.fp : "unknown",
    path: clip(body.path || "/", 80), lang: clip(body.lang || "", 12),
    tz: clip(body.tz || "", 40), scr: clip(body.screen || "", 12),
    ua: clip(ua, 110)
  };
}

/* ---------------- settings & blocklist ---------------- */
export async function getSettings(env) {
  const raw = await kv(env).get("settings", "json");
  const s = { ...DEFAULTS, ...(raw || {}) };
  BOOLS.forEach(k => { s[k] = !!s[k]; });
  return s;
}
function validateSettings(b) {
  const out = {};
  const title = clip(b.siteTitle, 200).trim();
  if (title.length < 3 || title.length > 90) throw Error("عنوان الموقع يجب أن يكون بين 3 و90 حرفًا.");
  out.siteTitle = title;
  out.description = clip(b.description, 400);
  if (out.description.length > 300) throw Error("الوصف أطول من 300 حرف.");
  out.announcement = clip(b.announcement, 400);
  if (out.announcement.length > 220) throw Error("الإعلان أطول من 220 حرفًا.");
  const t = Number(b.maxOutputTokens);
  if (!Number.isInteger(t) || t < 256 || t > 800) throw Error("حد التوكنز يجب أن يكون بين 256 و800.");
  out.maxOutputTokens = t;
  BOOLS.forEach(k => { out[k] = b[k] === true || b[k] === "true"; });
  return out;
}

async function getBlocklist(env) {
  return (await kv(env).get("blocklist", "json")) || { ip: {}, fp: {} };
}
export async function isBlocked(req, env) {
  const bl = await getBlocklist(env);
  if (bl.ip[clientIp(req)]) return true;
  const fp = req.headers.get("X-Lido-FP");
  return !!(fp && bl.fp[fp]);
}

/* ---------------- stats ---------------- */
async function bump(env, key) {
  const v = +(await kv(env).get(key)) || 0;
  await kv(env).put(key, String(v + 1), { expirationTtl: 400 * 86400 });
}
export async function bumpChat(env) {
  await bump(env, "stat:" + today() + ":chats");
  const total = +(await kv(env).get("stat:totalChats")) || 0;
  await kv(env).put("stat:totalChats", String(total + 1));
}
async function buildStats(env) {
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(today(i));
  const rows = await Promise.all(days.map(async d => ({
    date: d,
    views: +(await kv(env).get("stat:" + d + ":views")) || 0,
    chats: +(await kv(env).get("stat:" + d + ":chats")) || 0
  })));
  const last = rows[rows.length - 1];
  return { todayViews: last.views, todayChats: last.chats, totalChats: +(await kv(env).get("stat:totalChats")) || 0, last7: rows };
}

/* ---------------- collections ---------------- */
async function getCol(env, name) { return (await kv(env).get("col:" + name, "json")) || []; }
async function putCol(env, name, items) { await kv(env).put("col:" + name, JSON.stringify(items)); }

function cleanItem(name, body) {
  const schema = SCHEMAS[name], out = {};
  for (const [k, r] of Object.entries(schema)) {
    let v = body[k];
    if (r.bool) { out[k] = v === true || v === "true"; continue; }
    v = clip(v, (r.max || 200) + 1).trim();
    if (r.req && !v) throw Error("الحقل «" + k + "» مطلوب.");
    if (v.length > r.max) throw Error("الحقل «" + k + "» أطول من " + r.max + ".");
    if (r.slug && v && !/^[a-z0-9\u0600-\u06ff-]+$/i.test(v)) throw Error("الـ slug يقبل حروفًا وأرقامًا وشرطة فقط.");
    if (r.url && v && !/^https?:\/\//i.test(v)) throw Error("الرابط يجب أن يبدأ بـ http(s)://");
    if (r.img && v && !/^(https?:\/\/|\/api\/media\/)/i.test(v)) throw Error("رابط الصورة غير صالح.");
    if (r.date && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw Error("تاريخ غير صالح.");
    if (r.iso && v && isNaN(Date.parse(v))) throw Error("تاريخ الجدولة غير صالح.");
    out[k] = v;
  }
  return out;
}

async function colRoute(req, env, name, id) {
  if (name === "media") return req.method === "GET" ? json({ items: await getCol(env, "media") }) : fail("غير مدعوم", 405);
  if (!SCHEMAS[name]) return fail("مجموعة غير معروفة", 404);

  if (req.method === "GET") return json({ items: await getCol(env, name) });

  if (req.method === "PUT") {
    if (!id) return fail("معرّف مفقود");
    const items = await getCol(env, name);
    const clean = cleanItem(name, await readJson(req, 200_000));
    if (clean.slug && items.some(i => i.slug === clean.slug && i.id !== id)) return fail("هذا الـ slug مستخدم بالفعل.", 409);
    const now = Date.now();
    if (id === "new") {
      if (items.length >= MAX_ITEMS) return fail("وصلت للحد الأقصى من العناصر.", 409);
      const item = { id: rid(), ...clean, createdAt: now, updatedAt: now };
      items.push(item); await putCol(env, name, items); return json({ item });
    }
    const idx = items.findIndex(i => i.id === id);
    if (idx < 0) return fail("العنصر غير موجود", 404);
    items[idx] = { ...items[idx], ...clean, id, updatedAt: now };
    await putCol(env, name, items); return json({ item: items[idx] });
  }

  if (req.method === "DELETE") {
    const items = await getCol(env, name), next = items.filter(i => i.id !== id);
    if (next.length === items.length) return fail("العنصر غير موجود", 404);
    await putCol(env, name, next); return json({ ok: true });
  }
  return fail("طريقة غير مدعومة", 405);
}

/* ---------------- media ---------------- */
function b64ToBytes(b64) {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function mediaUpload(req, env) {
  const b = await readJson(req, 12_000_000);
  const m = /^data:(image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm|ogg));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.data || ""));
  if (!m) return fail("الصيغ المسموحة: PNG, JPG, WEBP, GIF, MP4, WEBM, OGG.");
  const bytes = b64ToBytes(m[2]);
  const type = m[1];
  const maxBytes = type.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_IMG_BYTES;
  if (bytes.length > maxBytes) return fail(type.startsWith("video/") ? "الفيديو أكبر من 8MB." : "الصورة أكبر من 900KB.", 413);
  const items = await getCol(env, "media");
  if (items.length >= MAX_ITEMS) return fail("وصلت للحد الأقصى من الصور.", 409);
  const id = rid();
  await kv(env).put("media:" + id, bytes, { metadata: { type } });
  const item = { id, name: clip(b.name || "image", 80), type, size: bytes.length, url: "/api/media/" + id, createdAt: Date.now(), updatedAt: Date.now() };
  items.push(item); await putCol(env, "media", items);
  return json({ item });
}
async function mediaDelete(env, id) {
  const items = await getCol(env, "media"), next = items.filter(i => i.id !== id);
  if (next.length === items.length) return fail("الصورة غير موجودة", 404);
  await kv(env).delete("media:" + id); await putCol(env, "media", next);
  return json({ ok: true });
}
async function mediaServe(env, id) {
  if (!/^[a-f0-9]{16}$/.test(id)) return fail("غير موجود", 404);
  const { value, metadata } = await kv(env).getWithMetadata("media:" + id, { type: "arrayBuffer" });
  if (!value) return fail("غير موجود", 404);
  const type = metadata && MEDIA_TYPES[metadata.type] ? metadata.type : "application/octet-stream";
  return new Response(value, { headers: {
    "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'"
  } });
}

/* ---------------- logs (visitors / admin logins) ---------------- */
async function listLog(env, prefix, url) {
  const limit = Math.min(200, Math.max(1, +url.searchParams.get("limit") || 100));
  const cursor = url.searchParams.get("cursor") || undefined;
  const res = await kv(env).list({ prefix, limit, cursor });
  return json({
    items: res.keys.map(k => k.metadata).filter(Boolean),
    cursor: res.list_complete ? null : res.cursor
  });
}
async function writeLog(env, prefix, rec, ttl) {
  // metadata ≤ 1KB: نقتطع الحقول الطويلة إن لزم
  let meta = rec;
  if (JSON.stringify(meta).length > 950) meta = { ...rec, ua: "", city: "" };
  await kv(env).put(prefix + revStamp() + ":" + rid(), "1", { metadata: meta, expirationTtl: ttl });
}

/* ---------------- login (rate limit + audit) ---------------- */
async function adminLogin(req, env) {
  const ip = clientIp(req), rlKey = "rl:login:" + ip;
  const tries = +(await kv(env).get(rlKey)) || 0;
  const body = await readJson(req, 4000).catch(() => ({}));
  const rec = { ...visitorRecord(req, body), ok: false };
  if (tries >= 8) { await writeLog(env, "login:", { ...rec, ok: false }, LOGIN_TTL); return fail("محاولات كثيرة. حاول بعد 10 دقائق.", 429); }
  const ok = !!env.ADMIN_TOKEN && safeEqual(body.token, env.ADMIN_TOKEN);
  rec.ok = ok;
  await writeLog(env, "login:", rec, LOGIN_TTL);
  if (!ok) { await kv(env).put(rlKey, String(tries + 1), { expirationTtl: 600 }); return fail("رمز الإدارة غير صحيح.", 401); }
  await kv(env).delete(rlKey);
  const sessionToken = await createAdminSession(kv(env));
  return json({ ok: true }, 200, { "Set-Cookie": adminSessionCookie(sessionToken) });
}
async function authed(req, env) {
  const store = kv(env);
  return !!store && isAdminSession(req, store);
}

/* ---------------- public endpoints ---------------- */
async function publicSettings(env) {
  const s = await getSettings(env);
  return json({
    siteTitle: s.siteTitle, description: s.description, announcement: s.announcement, maintenance: s.maintenance,
    featureChat: s.featureChat, featureStudio: s.featureStudio, featureFiles: s.featureFiles, featureCode: s.featureCode
  }, 200, { "Cache-Control": "public, max-age=5" });
}
async function publicCol(env, name) {
  if (!SCHEMAS[name]) return fail("غير موجود", 404);
  const now = Date.now();
  const items = (await getCol(env, name)).filter(i => i.published && (!i.publishAt || Date.parse(i.publishAt) <= now));
  return json({ items }, 200, { "Cache-Control": "public, max-age=10" });
}
async function track(req, env, ctx) {
  const body = await readJson(req, 4000).catch(() => ({}));
  const rec = visitorRecord(req, body);
  if (rec.br === "Bot") return json({ ok: true });
  const bl = await getBlocklist(env);
  if (bl.ip[rec.ip] || bl.fp[rec.fp]) return json({ blocked: true }, 403);
  const onlineKey = "online:" + (rec.fp !== "unknown" ? rec.fp : rec.ip);
  if (body.ping) { await kv(env).put(onlineKey, "1", { expirationTtl: 60 }); return json({ ok: true }); }
  const job = (async () => {
    await kv(env).put(onlineKey, "1", { expirationTtl: 60 });
    await bump(env, "stat:" + today() + ":views");
    const seenKey = "seen:" + (rec.fp !== "unknown" ? rec.fp : rec.ip);
    if (!(await kv(env).get(seenKey))) {
      await kv(env).put(seenKey, "1", { expirationTtl: 1800 });
      await writeLog(env, "v:", rec, VISITOR_TTL);
    }
  })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
  return json({ ok: true });
}

/* ---------------- contact form (inbox) ---------------- */
async function adjUnread(env, d) {
  const v = Math.max(0, (+(await kv(env).get("inbox:unread")) || 0) + d);
  await kv(env).put("inbox:unread", String(v));
}
async function contact(req, env) {
  const body = await readJson(req, 8000).catch(() => null);
  if (!body) return fail("طلب غير صالح");
  if (body.website) return json({ ok: true }); // honeypot ضد البوتات
  const rec = visitorRecord(req, body), bl = await getBlocklist(env);
  if (bl.ip[rec.ip] || bl.fp[rec.fp]) return fail("غير مسموح", 403);
  const name = clip(body.name, 80).trim(), contactV = clip(body.contact, 120).trim(), message = clip(body.message, 3000).trim();
  if (!name || !contactV || message.length < 5) return fail("أكمل الاسم ووسيلة التواصل والرسالة.");
  const rl = "rl:contact:" + rec.ip, n = +(await kv(env).get(rl)) || 0;
  if (n >= 5) return fail("رسائل كثيرة. حاول لاحقًا.", 429);
  await kv(env).put(rl, String(n + 1), { expirationTtl: 3600 });
  const t = Date.now();
  const meta = { t, name: clip(name, 40), contact: clip(contactV, 50), preview: clip(message, 60), read: false };
  await kv(env).put("msg:" + revStamp() + ":" + rid(), JSON.stringify({ name, contact: contactV, message, ip: rec.ip, fp: rec.fp, t }), { metadata: meta, expirationTtl: 180 * 86400 });
  await adjUnread(env, 1);
  return json({ ok: true });
}
const okKey = (k, pre) => typeof k === "string" && k.startsWith(pre) && k.length < 80;

async function inboxRoute(req, env, url, parts) {
  if (parts[3] === "msg" && req.method === "GET") {
    const key = url.searchParams.get("key");
    if (!okKey(key, "msg:")) return fail("مفتاح غير صالح");
    const v = await kv(env).get(key, "json");
    return v ? json(v) : fail("الرسالة غير موجودة", 404);
  }
  if (parts[3] === "read" && req.method === "POST") {
    const { key } = await readJson(req, 1000);
    if (!okKey(key, "msg:")) return fail("مفتاح غير صالح");
    const { value, metadata } = await kv(env).getWithMetadata(key, "text");
    if (value == null) return fail("الرسالة غير موجودة", 404);
    if (metadata && !metadata.read) {
      await kv(env).put(key, value, { metadata: { ...metadata, read: true }, expirationTtl: 180 * 86400 });
      await adjUnread(env, -1);
    }
    return json({ ok: true });
  }
  if (req.method === "DELETE") {
    const { key } = await readJson(req, 1000);
    if (!okKey(key, "msg:")) return fail("مفتاح غير صالح");
    const { metadata } = await kv(env).getWithMetadata(key, "text");
    await kv(env).delete(key);
    if (metadata && !metadata.read) await adjUnread(env, -1);
    return json({ ok: true });
  }
  if (req.method === "GET") {
    const limit = Math.min(100, +url.searchParams.get("limit") || 50);
    const res = await kv(env).list({ prefix: "msg:", limit, cursor: url.searchParams.get("cursor") || undefined });
    return json({ items: res.keys.map(k => ({ key: k.name, ...(k.metadata || {}) })), cursor: res.list_complete ? null : res.cursor });
  }
  return fail("طريقة غير مدعومة", 405);
}

/* ---------------- audit log ---------------- */
async function audit(env, req, action) {
  await writeLog(env, "audit:", { t: Date.now(), action: clip(action, 120), ip: clientIp(req), fp: clip(req.headers.get("X-Lido-FP") || "", 32) }, LOGIN_TTL);
}


/* ---------------- universal live content blocks ---------------- */
function cleanContentBlock(body) {
  const page = clip(body.page || "*", 160).trim();
  const selector = clip(body.selector || "main", 100).trim();
  const type = clip(body.type || "text", 20).trim();
  const placement = clip(body.placement || "append", 20).trim();
  if (!(page === "*" || (/^\/[a-zA-Z0-9_./-]*$/.test(page) && !page.includes("..")))) throw Error("مسار الصفحة غير صالح.");
  if (!/^(?:[a-zA-Z][a-zA-Z0-9-]*|#[a-zA-Z][\w-]*|\.[a-zA-Z][\w-]*)$/.test(selector)) throw Error("المحدد يقبل اسم عنصر أو class أو id فقط.");
  if (!["text","image","video","program","link"].includes(type)) throw Error("نوع المحتوى غير مدعوم.");
  if (!["before","after","append","prepend"].includes(placement)) throw Error("موضع الإضافة غير صالح.");
  const title = clip(body.title, 140).trim();
  const text = clip(body.text, 5000).trim();
  const url = clip(body.url, 1200).trim();
  const media = clip(body.media, 300).trim();
  if (url && !/^(https?:\/\/|\/)/i.test(url)) throw Error("الرابط يجب أن يبدأ بـ https:// أو /.");
  if (media && !/^\/api\/media\/[a-f0-9]{16}$/.test(media)) throw Error("ملف الوسائط غير صالح.");
  if (type === "image" && !media && !url) throw Error("اختر صورة من مكتبة الوسائط أو أضف رابطًا.");
  if (type === "video" && !media && !url) throw Error("ارفع فيديو من جهازك أو أضف رابطًا.");
  if (["program","link"].includes(type) && !url) throw Error("أضف رابطًا لهذا العنصر.");
  if (type === "text" && !title && !text) throw Error("أضف عنوانًا أو نصًا.");
  return { page, selector, type, placement, title, text, url, media, published: body.published !== false };
}
async function saveContentRevision(env) {
  await kv(env).put("content:revision", String(Date.now()));
}
async function publicContent(env, url) {
  const page = clip(url.searchParams.get("path") || "/", 160);
  const now = Date.now();
  const items = (await getCol(env, "content")).filter(item =>
    item.published && (item.page === "*" || item.page === page) &&
    (!item.publishAt || Date.parse(item.publishAt) <= now)
  ).sort((a,b)=>(a.sort||0)-(b.sort||0));
  const revision = +(await kv(env).get("content:revision")) || 0;
  return json({ items, revision }, 200, { "Cache-Control": "no-store" });
}
async function contentRoute(req, env, id) {
  const items = await getCol(env, "content");
  if (req.method === "GET") return json({ items });
  if (req.method === "PUT") {
    let clean;
    try { clean = cleanContentBlock(await readJson(req, 12000)); }
    catch (error) { return fail(error.message || "محتوى غير صالح.", error.status || 400); }
    const now = Date.now();
    if (!id || id === "new") {
      if (items.length >= MAX_ITEMS) return fail("وصلت للحد الأقصى من العناصر.", 409);
      const item = { id: rid(), ...clean, sort: items.length, createdAt: now, updatedAt: now };
      items.push(item); await putCol(env, "content", items); await saveContentRevision(env);
      return json({ item });
    }
    const index = items.findIndex(item => item.id === id);
    if (index < 0) return fail("العنصر غير موجود.", 404);
    items[index] = { ...items[index], ...clean, id, updatedAt: now };
    await putCol(env, "content", items); await saveContentRevision(env);
    return json({ item: items[index] });
  }
  if (req.method === "DELETE") {
    const next = items.filter(item => item.id !== id);
    if (next.length === items.length) return fail("العنصر غير موجود.", 404);
    await putCol(env, "content", next); await saveContentRevision(env);
    return json({ ok: true });
  }
  return fail("طريقة غير مدعومة.", 405);
}

/* ---------------- main router ---------------- */
export async function handleApi(req, env, ctx) {
  const res = await handleApiInner(req, env, ctx);
  try {
    const p = new URL(req.url).pathname;
    if (res && res.status < 400 && req.method !== "GET" && p.startsWith("/api/admin/") && p !== "/api/admin/login" && !p.startsWith("/api/admin/inbox/read")) {
      const job = audit(env, req, req.method + " " + p.replace("/api/admin/", ""));
      if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
    }
  } catch { /* التدقيق لا يجب أن يكسر الطلب */ }
  return res;
}
async function handleApiInner(req, env, ctx) {
  const url = new URL(req.url), p = url.pathname;
  if (!p.startsWith("/api/")) return null;
  const parts = p.split("/").filter(Boolean); // ["api", ...]

  try {
    // public
    if (p === "/api/track" && req.method === "POST") return await track(req, env, ctx);
    if (p === "/api/contact" && req.method === "POST") return await contact(req, env);
    if (p === "/api/public/settings" && req.method === "GET") return await publicSettings(env);
    if (p === "/api/public/content" && req.method === "GET") return await publicContent(env, url);
    if (parts[1] === "public" && parts[2] === "col" && req.method === "GET") return await publicCol(env, parts[3]);
    if (parts[1] === "media" && req.method === "GET" && parts[2]) return await mediaServe(env, parts[2]);

    if (parts[1] !== "admin") return null;
    if (p === "/api/admin/login" && req.method === "POST") return await adminLogin(req, env);

    // everything below needs auth
    if (!(await authed(req, env))) return fail("غير مصرح", 401);
    const route = parts[2];

    if (route === "overview" && req.method === "GET") {
      const [settings, stats, pages, branches, posts, media, unread, online] = await Promise.all([
        getSettings(env), buildStats(env), getCol(env, "pages"), getCol(env, "branches"), getCol(env, "posts"), getCol(env, "media"),
        kv(env).get("inbox:unread"), kv(env).list({ prefix: "online:", limit: 1000 })
      ]);
      return json({
        settings, stats, online: online.keys.length, services: { geminiConfigured: !!env.GEMINI_API_KEY },
        counts: { pages: pages.length, branches: branches.length, posts: posts.length, media: media.length, unread: +unread || 0 }
      });
    }

    if (route === "content") return await contentRoute(req, env, parts[3]);

    if (route === "settings" && req.method === "PUT") {
      const clean = validateSettings(await readJson(req, 20_000));
      await kv(env).put("settings", JSON.stringify(clean));
      return json({ settings: clean });
    }

    if (route === "col") return await colRoute(req, env, parts[3], parts[4]);

    if (route === "media") {
      if (req.method === "POST") return await mediaUpload(req, env);
      if (req.method === "DELETE" && parts[3]) return await mediaDelete(env, parts[3]);
    }

    if (route === "inbox") return await inboxRoute(req, env, url, parts);
    if (route === "audit" && req.method === "GET") return await listLog(env, "audit:", url);
    if (route === "visitors" && req.method === "GET") return await listLog(env, "v:", url);
    if (route === "logins" && req.method === "GET") return await listLog(env, "login:", url);

    if (route === "block") {
      const bl = await getBlocklist(env);
      if (req.method === "GET") {
        const items = [];
        for (const t of ["ip", "fp"]) for (const [value, m] of Object.entries(bl[t])) items.push({ type: t, value, note: m.note, t: m.t });
        return json({ items: items.sort((a, b) => b.t - a.t) });
      }
      const b = await readJson(req, 2000);
      if (!["ip", "fp"].includes(b.type)) return fail("نوع غير صالح");
      const value = clip(b.value, 64).trim();
      if (!value || value === "unknown") return fail("قيمة غير صالحة");
      if (req.method === "POST") {
        if (b.type === "ip" && value === clientIp(req)) return fail("لا يمكنك حظر عنوانك الحالي.");
        if (Object.keys(bl[b.type]).length >= 500) return fail("قائمة الحظر ممتلئة.", 409);
        bl[b.type][value] = { note: clip(b.note, 100), t: Date.now() };
      } else if (req.method === "DELETE") delete bl[b.type][value];
      else return fail("طريقة غير مدعومة", 405);
      await kv(env).put("blocklist", JSON.stringify(bl));
      return json({ ok: true });
    }

    return fail("مسار غير موجود", 404);
  } catch (e) {
    return fail(e.message || "خطأ في الخادم", e.status || 500);
  }
}

export default {
  async fetch(req, env, ctx) {
    const r = await handleApi(req, env, ctx);
    if (r) return r;
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response("Not found", { status: 404 });
  }
};
