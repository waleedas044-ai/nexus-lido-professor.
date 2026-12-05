import express from "express";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { verifyTenantIdentity } from "./tenant-identity.js";
import { TenantWhatsAppManager } from "./tenant-whatsapp-manager.js";

const MAX_PHOTOS = 500;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_STORED_IMAGE_BYTES = 900 * 1024;
const PHOTO_INDEX_KEY = "studio/photos/index";
const REPLY_KEY = "studio/replies/rules";
const SCHEDULE_KEY = "studio/schedule/config";
const manager = new TenantWhatsAppManager({ maxSessions: Number(process.env.WHATSAPP_MAX_SESSIONS || 100) });

export async function restoreTenantSessions() {
  return manager.restoreSessions();
}

function validPhotoId(value) { return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value); }
function validateRules(input) {
  if (!Array.isArray(input) || input.length > 100) return null;
  const ids = new Set(); const output = [];
  for (const item of input) {
    if (!item || typeof item !== "object") return null;
    const id = typeof item.id === "string" ? item.id.slice(0, 80) : "";
    const trigger = typeof item.trigger === "string" ? item.trigger.trim().slice(0, 120) : "";
    const reply = typeof item.reply === "string" ? item.reply.trim().slice(0, 1000) : "";
    if (!id || !trigger || !reply || ids.has(id)) return null;
    ids.add(id); output.push({ id, trigger, reply });
  }
  return output;
}
async function readJsonRecord(store, key, fallback) {
  const value = await store.read(key);
  if (!value) return fallback;
  const parsed = JSON.parse(value.toString("utf8"));
  return parsed;
}
async function makeProfileImage(input) {
  let output;
  for (const width of [640, 512, 384]) for (const quality of [82, 72, 60]) {
    output = await sharp(input, { limitInputPixels: 40000000 }).rotate()
      .resize(width, width, { fit: "cover", position: "attention", withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true }).toBuffer();
    if (output.byteLength <= MAX_STORED_IMAGE_BYTES) return output;
  }
  throw new Error("Image exceeds the processed storage limit.");
}
function quietNow(schedule) {
  if (!schedule?.quietHours?.enabled) return false;
  const parse = value => { const [h,m] = String(value || "00:00").split(":").map(Number); return h * 60 + m; };
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const now = Number(parts.find(x => x.type === "hour")?.value || 0) * 60 + Number(parts.find(x => x.type === "minute")?.value || 0);
  const start = parse(schedule.quietHours.start); const end = parse(schedule.quietHours.end);
  return start === end ? false : start < end ? now >= start && now < end : now >= start || now < end;
}

export function createTenantRouter() {
  const router = express.Router();
  router.use((req, res, next) => {
    if (req.method === "GET" && req.path === "/health") return next();
    if (req.method === "POST" && req.path === "/schedule/tick") return next();
    try {
      const identity = verifyTenantIdentity(req.get("x-nexus-identity"), process.env.WHATSAPP_IDENTITY_SECRET);
      req.nexusTenant = identity.tenantId;
      next();
    } catch { res.status(401).json({ error: "جلسة NEXUS غير صالحة أو انتهت. سجّل الدخول مجددًا." }); }
  });

  router.get("/health", (_req, res) => res.set("Cache-Control", "no-store").json({ status: "ok", service: "nexus-whatsapp-backend", multiTenant: true }));
  router.get("/status", (req, res) => res.set("Cache-Control", "no-store").json(manager.status(req.nexusTenant)));
  router.post("/connect", async (req, res) => { try { res.set("Cache-Control", "no-store").json(await manager.connect(req.nexusTenant)); } catch { res.status(503).json({ error: "تعذّر بدء جلسة واتساب لهذا الحساب." }); } });
  router.post("/disconnect", async (req, res) => { try { res.set("Cache-Control", "no-store").json({ ok: true, ...(await manager.disconnect(req.nexusTenant)) }); } catch { res.status(503).json({ error: "تعذّر فصل جلسة هذا الحساب." }); } });
  router.post("/logout", async (req, res) => { try { res.set("Cache-Control", "no-store").json({ ok: true, sessionCleared: true, ...(await manager.logout(req.nexusTenant)) }); } catch { res.status(503).json({ error: "تعذّر مسح جلسة هذا الحساب." }); } });

  router.get("/replies", async (req, res) => { try { const rules = await readJsonRecord(manager.storeFor(req.nexusTenant), REPLY_KEY, []); res.set("Cache-Control", "no-store").json({ rules, enabled: rules.length > 0 }); } catch { res.status(503).json({ error: "تعذّرت قراءة قواعد الرد لهذا الحساب." }); } });
  router.put("/replies", async (req, res) => {
    const rules = validateRules(req.body?.rules); if (!rules) return res.status(400).json({ error: "قواعد الرد غير صالحة أو تجاوزت الحد الأقصى." });
    try { const store = manager.storeFor(req.nexusTenant); if (rules.length) await store.write(REPLY_KEY, Buffer.from(JSON.stringify(rules))); else await store.delete(REPLY_KEY); res.set("Cache-Control", "no-store").json({ ok: true, count: rules.length, enabled: rules.length > 0 }); }
    catch { res.status(503).json({ error: "تعذّر حفظ قواعد الرد لهذا الحساب." }); }
  });

  router.get("/photos", async (req, res) => { try { const photos = await readJsonRecord(manager.storeFor(req.nexusTenant), PHOTO_INDEX_KEY, []); res.set("Cache-Control", "no-store").json({ photos }); } catch { res.status(503).json({ error: "تعذّرت قراءة مكتبة الصور." }); } });
  router.post("/photos", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: MAX_UPLOAD_BYTES }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "أرسل ملف JPG أو PNG أو WEBP." });
    try { const store = manager.storeFor(req.nexusTenant); const photos = await readJsonRecord(store, PHOTO_INDEX_KEY, []); if (photos.length >= MAX_PHOTOS) return res.status(409).json({ error: "وصلت المكتبة إلى الحد الأقصى." });
      const image = await makeProfileImage(req.body); const id = randomUUID(); const name = String(req.get("x-file-name") || "profile-image").slice(0,160);
      await store.write("studio/photos/" + id, image); const photo = { id, name, type: "image/jpeg", size: image.byteLength, createdAt: Date.now() }; photos.push(photo); await store.write(PHOTO_INDEX_KEY, Buffer.from(JSON.stringify(photos)));
      res.status(201).set("Cache-Control", "no-store").json({ photo });
    } catch { res.status(400).json({ error: "تعذّر معالجة الصورة أو حفظها." }); }
  });
  router.get("/photos/:id", async (req, res) => { if (!validPhotoId(req.params.id)) return res.status(400).end(); try { const image = await manager.storeFor(req.nexusTenant).read("studio/photos/" + req.params.id); if (!image) return res.status(404).end(); res.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(image); } catch { res.status(503).end(); } });
  router.delete("/photos/:id", async (req, res) => { if (!validPhotoId(req.params.id)) return res.status(400).json({ error: "معرّف الصورة غير صالح." }); try { const store = manager.storeFor(req.nexusTenant); const photos = await readJsonRecord(store, PHOTO_INDEX_KEY, []); const next = photos.filter(item => item.id !== req.params.id); if (next.length === photos.length) return res.status(404).json({ error: "الصورة غير موجودة." }); await store.delete("studio/photos/" + req.params.id); await store.write(PHOTO_INDEX_KEY, Buffer.from(JSON.stringify(next))); res.json({ ok: true, count: next.length }); } catch { res.status(503).json({ error: "تعذّر حذف الصورة." }); } });
  router.post("/profile-picture/:id", async (req, res) => { if (!validPhotoId(req.params.id)) return res.status(400).json({ error: "معرّف الصورة غير صالح." }); const socket = manager.socketFor(req.nexusTenant); if (!socket || manager.status(req.nexusTenant).connection !== "connected" || !socket.user?.id) return res.status(409).json({ error: "اربط حساب واتساب أولًا." }); try { const image = await manager.storeFor(req.nexusTenant).read("studio/photos/" + req.params.id); if (!image) return res.status(404).json({ error: "الصورة غير موجودة." }); await socket.updateProfilePicture(socket.user.id, image); res.set("Cache-Control", "no-store").json({ ok: true, updatedAt: new Date().toISOString() }); } catch { res.status(502).json({ error: "تعذّر تحديث صورة حساب واتساب." }); } });

  router.get("/schedule", async (req, res) => { try { res.set("Cache-Control", "no-store").json({ schedule: await readJsonRecord(manager.storeFor(req.nexusTenant), SCHEDULE_KEY, null) }); } catch { res.status(503).json({ error: "تعذّرت قراءة الجدولة." }); } });
  router.put("/schedule", async (req, res) => {
    const intervalMinutes = Number(req.body?.intervalMinutes); const mode = req.body?.mode === "random" ? "random" : "sequential"; const enabled = req.body?.enabled !== false;
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 60 || intervalMinutes > 43200) return res.status(400).json({ error: "الفاصل يجب أن يكون من ساعة إلى 30 يومًا." });
    const quiet = req.body?.quietHours || {}; const pattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (quiet.enabled && (!pattern.test(quiet.start || "") || !pattern.test(quiet.end || ""))) return res.status(400).json({ error: "أوقات الهدوء غير صالحة." });
    try { const store = manager.storeFor(req.nexusTenant); const photos = await readJsonRecord(store, PHOTO_INDEX_KEY, []); if (enabled && !manager.status(req.nexusTenant).whatsappConnected) return res.status(409).json({ error: "اربط واتساب قبل تشغيل الجدولة." }); if (enabled && !photos.length) return res.status(409).json({ error: "ارفع صورة واحدة على الأقل." });
      const old = await readJsonRecord(store, SCHEDULE_KEY, null); const schedule = { enabled, intervalMinutes, mode, quietHours: { enabled: !!quiet.enabled, start: quiet.start || "23:00", end: quiet.end || "07:00" }, lastPhotoId: old?.lastPhotoId || null, lastRunAt: old?.lastRunAt || null, lastError: null, nextAt: Date.now() + intervalMinutes * 60000 };
      await store.write(SCHEDULE_KEY, Buffer.from(JSON.stringify(schedule))); res.set("Cache-Control", "no-store").json({ ok: true, schedule });
    } catch { res.status(503).json({ error: "تعذّر حفظ الجدولة." }); }
  });
  router.delete("/schedule", async (req, res) => { try { const store = manager.storeFor(req.nexusTenant); const old = await readJsonRecord(store, SCHEDULE_KEY, null); await store.write(SCHEDULE_KEY, Buffer.from(JSON.stringify({ ...(old || {}), enabled: false, nextAt: 0 }))); res.json({ ok: true }); } catch { res.status(503).json({ error: "تعذّر إيقاف الجدولة." }); } });

  // The Cloudflare cron invokes this path with the private service bearer token.
  // It only touches sockets already owned by this backend process; never accepts a tenant id from the caller.
  router.post("/schedule/tick", async (_req, res) => {
    let processed = 0;
    for (const tenantId of manager.tenantIds()) {
      const store = manager.storeFor(tenantId); const socket = manager.socketFor(tenantId);
      if (!socket || manager.status(tenantId).connection !== "connected" || !socket.user?.id) continue;
      try { const schedule = await readJsonRecord(store, SCHEDULE_KEY, null); if (!schedule?.enabled || Date.now() < Number(schedule.nextAt || 0) || quietNow(schedule)) continue;
        const photos = await readJsonRecord(store, PHOTO_INDEX_KEY, []); if (!photos.length) { schedule.enabled = false; schedule.lastError = "مكتبة الصور فارغة."; await store.write(SCHEDULE_KEY, Buffer.from(JSON.stringify(schedule))); continue; }
        const choices = schedule.mode === "random" && photos.length > 1 ? photos.filter(p => p.id !== schedule.lastPhotoId) : photos;
        const index = schedule.mode === "random" ? Math.floor(Math.random() * choices.length) : (photos.findIndex(p => p.id === schedule.lastPhotoId) + 1 + photos.length) % photos.length;
        const photo = schedule.mode === "random" ? (choices[index] || photos[0]) : photos[index]; const image = await store.read("studio/photos/" + photo.id); if (!image) continue;
        await socket.updateProfilePicture(socket.user.id, image); schedule.lastPhotoId = photo.id; schedule.lastRunAt = Date.now(); schedule.lastError = null; schedule.nextAt = Date.now() + Number(schedule.intervalMinutes) * 60000; await store.write(SCHEDULE_KEY, Buffer.from(JSON.stringify(schedule))); processed++;
      } catch { /* Keep tenant errors isolated; never stop another tenant schedule. */ }
    }
    res.set("Cache-Control", "no-store").json({ ok: true, processed });
  });

  router.all("*", (_req, res) => res.status(404).json({ error: "WhatsApp endpoint not found." }));
  return router;
}
