import express from "express";
import sharp from "sharp";
import { randomUUID, timingSafeEqual } from "node:crypto";
import makeWASocket, { DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import { createTenantRouter, restoreTenantSessions } from "./tenant-router.js";
import {
  createPersistentAuthState,
  hasSavedCredentials,
  getAutoConnectPreference,
  setAutoConnectPreference,
  readPersistentRecord,
  writePersistentRecord,
  deletePersistentRecord,
  clearPersistentAuthState
} from "./auth-store.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "160kb" }));

// All backend endpoints except the liveness probe require the Cloudflare-to-Wispbyte
// service token. The browser never receives this token.
const backendToken = process.env.WHATSAPP_BACKEND_TOKEN || "";
app.use((request, response, next) => {
  if (request.method === "GET" && request.path === "/health") return next();
  const supplied = request.headers.authorization || "";
  const expected = "Bearer " + backendToken;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (backendToken.length < 32 || a.length !== b.length || !timingSafeEqual(a, b)) {
    return response.status(401).json({ error: "Unauthorized backend request." });
  }
  next();
});

// All WhatsApp routes are now handled by the signed-identity tenant router.
// Its terminal 404 prevents requests from falling through to legacy single-user handlers.
app.use("/", createTenantRouter());

const status = {
  connection: "disconnected",
  qrDataUrl: null,
  connectedAt: null,
  lastError: null
};

let socket = null;
let connecting = null;
let reconnectTimer = null;
let suppressReconnect = false;


const REPLY_RULES_KEY = "studio/replies/rules";
const recentMessageIds = new Map();
const MESSAGE_DEDUPE_TTL_MS = 5 * 60 * 1000;

async function readReplyRules() {
  const data = await readPersistentRecord(REPLY_RULES_KEY);
  if (!data) return [];
  try {
    const parsed = JSON.parse(data.toString("utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new Error("Reply rules record is corrupted.");
  }
}

function validateReplyRules(input) {
  if (!Array.isArray(input) || input.length > 100) return null;
  const ids = new Set();
  const rules = [];
  for (const item of input) {
    if (!item || typeof item !== "object") return null;
    const id = typeof item.id === "string" ? item.id.slice(0, 80) : "";
    const trigger = typeof item.trigger === "string" ? item.trigger.trim().slice(0, 120) : "";
    const reply = typeof item.reply === "string" ? item.reply.trim().slice(0, 1000) : "";
    if (!id || !trigger || !reply || ids.has(id)) return null;
    ids.add(id);
    rules.push({ id, trigger, reply });
  }
  return rules;
}

function extractIncomingText(message) {
  let current = message;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current.conversation === "string") return current.conversation;
    if (typeof current.extendedTextMessage?.text === "string") return current.extendedTextMessage.text;
    current = current.ephemeralMessage?.message
      || current.deviceSentMessage?.message
      || current.viewOnceMessage?.message
      || current.viewOnceMessageV2?.message
      || current.viewOnceMessageV2Extension?.message;
  }
  return "";
}

function normalizeMatchText(value) {
  return String(value || "").toLocaleLowerCase("ar")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ـ/g, "")
    .trim();
}

async function handleIncomingMessage(message) {
  let text = "";
  let remoteJid = "";
  try {
    const key = message?.key;
    if (!key || key.fromMe || !key.id) return;
    remoteJid = typeof key.remoteJid === "string" ? key.remoteJid : "";
    if (!remoteJid || remoteJid === "status@broadcast" || remoteJid.endsWith("@g.us")
      || remoteJid.endsWith("@broadcast") || remoteJid.endsWith("@newsletter")) return;
    if (!remoteJid.endsWith("@s.whatsapp.net") && !remoteJid.endsWith("@lid")) return;

    const now = Date.now();
    for (const [id, seenAt] of recentMessageIds) {
      if (now - seenAt > MESSAGE_DEDUPE_TTL_MS) recentMessageIds.delete(id);
    }
    if (recentMessageIds.has(key.id)) return;
    recentMessageIds.set(key.id, now);
    if (recentMessageIds.size > 2000) {
      const oldest = recentMessageIds.keys().next().value;
      if (oldest) recentMessageIds.delete(oldest);
    }

    text = extractIncomingText(message.message);
    if (!text || text.length > 5000) return;
    const rules = await readReplyRules();
    const normalizedText = normalizeMatchText(text);
    const matched = rules.find(rule => {
      const trigger = normalizeMatchText(rule.trigger);
      return trigger && normalizedText.includes(trigger);
    });
    if (!matched || !socket || status.connection !== "connected") return;

    // Only the current message text is inspected in memory. Neither message
    // text nor sender identifiers are written to logs, D1, or durable storage.
    await socket.sendMessage(remoteJid, { text: matched.reply });
  } catch {
    // Deliberately avoid logging message payloads, sender identifiers, or text.
  } finally {
    text = "";
    remoteJid = "";
  }
}

const MAX_STUDIO_PHOTOS = 500;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_STORED_IMAGE_BYTES = 900 * 1024;
const PHOTO_INDEX_KEY = "studio/photos/index";
const SCHEDULE_KEY = "studio/schedule/config";
const SCHEDULE_ENABLED_KEY = "studio/schedule/enabled";

async function readPhotoIndex() {
  const data = await readPersistentRecord(PHOTO_INDEX_KEY);
  if (!data) return [];
  try {
    const parsed = JSON.parse(data.toString("utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new Error("Photo library index is corrupted.");
  }
}

async function savePhotoIndex(items) {
  await writePersistentRecord(PHOTO_INDEX_KEY, Buffer.from(JSON.stringify(items), "utf8"));
}

async function readSchedule() {
  const data = await readPersistentRecord(SCHEDULE_KEY);
  if (!data) return null;
  try { return JSON.parse(data.toString("utf8")); }
  catch { throw new Error("Schedule configuration is corrupted."); }
}

async function saveSchedule(schedule) {
  await writePersistentRecord(SCHEDULE_KEY, Buffer.from(JSON.stringify(schedule), "utf8"));
  if (schedule?.enabled) {
    await writePersistentRecord(SCHEDULE_ENABLED_KEY, Buffer.from("1"));
  } else {
    await deletePersistentRecord(SCHEDULE_ENABLED_KEY);
  }
}

async function makeProfileImage(input) {
  let output;
  for (const width of [640, 512, 384]) {
    for (const quality of [82, 72, 60]) {
      output = await sharp(input, { limitInputPixels: 40000000 })
        .rotate()
        .resize(width, width, { fit: "cover", position: "attention", withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (output.byteLength <= MAX_STORED_IMAGE_BYTES) return output;
    }
  }
  throw new Error("الصورة أكبر من الحد المسموح بعد المعالجة.");
}

function isValidPhotoId(value) {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}

function isQuietNow(schedule, date = new Date()) {
  if (!schedule?.quietHours?.enabled) return false;
  const parse = value => {
    const [h, m] = String(value || "00:00").split(":").map(Number);
    return h * 60 + m;
  };
  const start = parse(schedule.quietHours.start);
  const end = parse(schedule.quietHours.end);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const hour = Number(parts.find(part => part.type === "hour")?.value || 0);
  const minute = Number(parts.find(part => part.type === "minute")?.value || 0);
  const now = hour * 60 + minute;
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

async function runScheduledProfileUpdate() {
  const schedule = await readSchedule();
  if (!schedule?.enabled || Date.now() < Number(schedule.nextAt || 0)) return { skipped: true };
  if (!socket || status.connection !== "connected" || !socket.user?.id) {
    return { skipped: true, reason: "WhatsApp is not connected." };
  }
  if (isQuietNow(schedule)) return { skipped: true, reason: "Quiet hours are active." };

  const photos = await readPhotoIndex();
  if (!photos.length) {
    await saveSchedule({ ...schedule, enabled: false, lastError: "مكتبة الصور فارغة." });
    return { skipped: true, reason: "No photos are available." };
  }

  let next;
  if (schedule.mode === "random" && photos.length > 1) {
    const choices = photos.filter(photo => photo.id !== schedule.lastPhotoId);
    next = choices[Math.floor(Math.random() * choices.length)] || photos[0];
  } else {
    const previous = photos.findIndex(photo => photo.id === schedule.lastPhotoId);
    next = photos[(previous + 1 + photos.length) % photos.length];
  }

  try {
    const image = await readPersistentRecord("studio/photos/" + next.id);
    if (!image) throw new Error("الصورة المحددة غير موجودة في التخزين.");
    await socket.updateProfilePicture(socket.user.id, image);
    await saveSchedule({
      ...schedule,
      lastPhotoId: next.id,
      lastRunAt: Date.now(),
      lastError: null,
      nextAt: Date.now() + Number(schedule.intervalMinutes) * 60000
    });
    return { ok: true, photoId: next.id, nextAt: Date.now() + Number(schedule.intervalMinutes) * 60000 };
  } catch (error) {
    await saveSchedule({
      ...schedule,
      lastError: "تعذّر تحديث صورة واتساب. ستتم إعادة المحاولة لاحقًا.",
      nextAt: Date.now() + 10 * 60000
    });
    throw error;
  }
}


const quietLogger = {
  level: "silent",
  child() { return quietLogger; },
  trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}
};

function publicStatus() {
  return {
    connection: status.connection,
    qrDataUrl: status.qrDataUrl,
    connectedAt: status.connectedAt,
    lastError: status.lastError,
    whatsappConnected: status.connection === "connected"
  };
}

async function startConnection() {
  if (connecting) return connecting;
  if (socket && status.connection !== "disconnected") return publicStatus();

  connecting = (async () => {
    status.connection = "connecting";
    status.qrDataUrl = null;
    status.lastError = null;

    const { state, saveCreds } = await createPersistentAuthState();
    const currentSocket = makeWASocket({
      auth: state,
      logger: quietLogger,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      shouldSyncHistoryMessage: () => false
    });
    socket = currentSocket;

    currentSocket.ev.on("creds.update", () => {
      saveCreds().catch(() => {
        status.lastError = "تعذّر حفظ تحديث بيانات الجلسة المشفّرة.";
      });
    });

    currentSocket.ev.on("messages.upsert", update => {
      if (update?.type !== "notify" || !Array.isArray(update.messages)) return;
      for (const message of update.messages) void handleIncomingMessage(message);
    });

    // No chat-history or contact listeners are registered; only new notify messages are inspected transiently.
    currentSocket.ev.on("connection.update", async update => {
      if (update.qr) {
        try {
          status.qrDataUrl = await QRCode.toDataURL(update.qr, {
            errorCorrectionLevel: "M",
            margin: 2,
            width: 280
          });
          status.connection = "qr";
        } catch {
          status.lastError = "تعذّر تجهيز رمز QR.";
        }
      }

      if (update.connection === "open") {
        status.connection = "connected";
        status.qrDataUrl = null;
        status.connectedAt = new Date().toISOString();
        status.lastError = null;
      }

      if (update.connection === "close") {
        const code = update.lastDisconnect?.error?.output?.statusCode;
        status.connection = "disconnected";
        status.qrDataUrl = null;
        socket = null;

        if (suppressReconnect) {
          status.lastError = null;
        } else if (code === DisconnectReason.loggedOut) {
          await setAutoConnectPreference(false).catch(() => {});
          status.lastError = "تم إلغاء ربط الجهاز من واتساب. ابدأ الربط من جديد.";
        } else {
          status.lastError = "انقطع الاتصال. ستتم محاولة استعادة الجلسة تلقائيًا.";
          scheduleReconnect();
        }
      }
    });

    return publicStatus();
  })().catch(error => {
    status.connection = "disconnected";
    status.lastError = "تعذّر بدء اتصال واتساب. راجع إعدادات الخدمة ثم أعد المحاولة.";
    throw error;
  }).finally(() => {
    connecting = null;
  });

  return connecting;
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    try {
      if (await getAutoConnectPreference() && await hasSavedCredentials()) {
        await startConnection();
      }
    } catch {
      status.lastError = "تعذّرت استعادة جلسة واتساب.";
    }
  }, 2500);
}

app.get("/health", (_request, response) => {
  response.set("Cache-Control", "no-store");
  response.json({
    status: "ok",
    service: "nexus-whatsapp-backend",
    stage: "encrypted-session-photos-schedule-and-ephemeral-replies",
    whatsappConnected: status.connection === "connected"
  });
});

app.get("/status", (_request, response) => {
  response.set("Cache-Control", "no-store");
  response.json(publicStatus());
});

app.post("/connect", async (_request, response) => {
  try {
    await setAutoConnectPreference(true);
    await startConnection();
    response.set("Cache-Control", "no-store");
    response.json(publicStatus());
  } catch {
    response.status(503).json({
      error: status.lastError || "تعذّر بدء اتصال واتساب.",
      ...publicStatus()
    });
  }
});

app.post("/disconnect", async (_request, response) => {
  try {
    await setAutoConnectPreference(false);
  } catch {
    response.status(503).json({ error: "تعذّر حفظ اختيار الفصل المؤقت." });
    return;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  suppressReconnect = true;
  const currentSocket = socket;
  socket = null;
  if (currentSocket) currentSocket.end(new Error("Owner requested disconnect."));
  setTimeout(() => { suppressReconnect = false; }, 3000);
  status.connection = "disconnected";
  status.qrDataUrl = null;
  status.lastError = null;
  response.set("Cache-Control", "no-store");
  response.json({ ok: true, ...publicStatus() });
});

app.post("/logout", async (_request, response) => {
  try {
    await setAutoConnectPreference(false);
  } catch {
    response.status(503).json({ error: "تعذّر إيقاف الاستعادة التلقائية للجلسة." });
    return;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  suppressReconnect = true;
  const currentSocket = socket;
  socket = null;
  if (currentSocket) {
    try { await currentSocket.logout(); } catch { currentSocket.end(); }
  }
  try {
    await clearPersistentAuthState();
    status.connection = "disconnected";
    status.qrDataUrl = null;
    status.connectedAt = null;
    status.lastError = null;
    response.set("Cache-Control", "no-store");
    response.json({ ok: true, sessionCleared: true, ...publicStatus() });
  } catch {
    status.lastError = "تعذّر مسح بيانات الجلسة المشفّرة.";
    response.status(503).json({ error: status.lastError, ...publicStatus() });
  } finally {
    setTimeout(() => { suppressReconnect = false; }, 3000);
  }
});



app.get("/replies", async (_request, response) => {
  try {
    const rules = await readReplyRules();
    response.set("Cache-Control", "no-store").json({ rules, enabled: rules.length > 0 });
  } catch (error) {
    console.error("Reply rules read failed:", error?.code || error?.name || "unknown");
    response.status(503).json({ error: "تعذّرت قراءة قواعد الرد المشفّرة على السيرفر." });
  }
});

app.put("/replies", async (request, response) => {
  const rules = validateReplyRules(request.body?.rules);
  if (!rules) return response.status(400).json({ error: "قواعد الرد غير صالحة أو تجاوزت الحد الأقصى." });
  try {
    if (rules.length) {
      await writePersistentRecord(REPLY_RULES_KEY, Buffer.from(JSON.stringify(rules), "utf8"));
    } else {
      await deletePersistentRecord(REPLY_RULES_KEY);
    }
    response.set("Cache-Control", "no-store").json({ ok: true, count: rules.length, enabled: rules.length > 0 });
  } catch (error) {
    console.error("Reply rules write failed:", error?.code || error?.name || "unknown");
    response.status(503).json({ error: "تعذّر حفظ قواعد الرد المشفّرة على السيرفر." });
  }
});

app.get("/photos", async (_request, response) => {
  try {
    const photos = await readPhotoIndex();
    response.set("Cache-Control", "no-store").json({ photos });
  } catch {
    response.status(503).json({ error: "تعذّر قراءة مكتبة الصور المحفوظة." });
  }
});

app.post("/photos", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: MAX_UPLOAD_BYTES }), async (request, response) => {
  if (!Buffer.isBuffer(request.body) || !request.body.length) {
    response.status(400).json({ error: "أرسل ملف صورة JPG أو PNG أو WEBP." });
    return;
  }
  try {
    const photos = await readPhotoIndex();
    if (photos.length >= MAX_STUDIO_PHOTOS) {
      response.status(409).json({ error: "وصلت مكتبة الصور إلى الحد الأقصى وهو 500 صورة." });
      return;
    }
    const image = await makeProfileImage(request.body);
    const id = randomUUID();
    const name = String(request.headers["x-file-name"] || "profile-image").slice(0, 160);
    await writePersistentRecord("studio/photos/" + id, image);
    const item = { id, name, type: "image/jpeg", size: image.byteLength, createdAt: Date.now() };
    photos.push(item);
    await savePhotoIndex(photos);
    response.status(201).set("Cache-Control", "no-store").json({ photo: item });
  } catch (error) {
    response.status(400).json({ error: error?.message?.includes("Input") ? "ملف الصورة غير صالح." : "تعذّر رفع الصورة ومعالجتها على السيرفر." });
  }
});

app.get("/photos/:id", async (request, response) => {
  if (!isValidPhotoId(request.params.id)) return response.status(400).end();
  try {
    const image = await readPersistentRecord("studio/photos/" + request.params.id);
    if (!image) return response.status(404).end();
    response.set({
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff"
    }).send(image);
  } catch {
    response.status(503).end();
  }
});

app.delete("/photos/:id", async (request, response) => {
  if (!isValidPhotoId(request.params.id)) return response.status(400).json({ error: "معرّف الصورة غير صالح." });
  try {
    const photos = await readPhotoIndex();
    const next = photos.filter(photo => photo.id !== request.params.id);
    if (next.length === photos.length) return response.status(404).json({ error: "الصورة غير موجودة." });
    await deletePersistentRecord("studio/photos/" + request.params.id);
    await savePhotoIndex(next);
    response.json({ ok: true, count: next.length });
  } catch {
    response.status(503).json({ error: "تعذّر حذف الصورة من التخزين." });
  }
});

app.post("/profile-picture/:id", async (request, response) => {
  if (!isValidPhotoId(request.params.id)) return response.status(400).json({ error: "معرّف الصورة غير صالح." });
  if (!socket || status.connection !== "connected" || !socket.user?.id) {
    return response.status(409).json({ error: "اربط حساب واتساب أولًا." });
  }
  try {
    const image = await readPersistentRecord("studio/photos/" + request.params.id);
    if (!image) return response.status(404).json({ error: "الصورة غير موجودة." });
    await socket.updateProfilePicture(socket.user.id, image);
    response.set("Cache-Control", "no-store").json({ ok: true, updatedAt: new Date().toISOString() });
  } catch {
    response.status(502).json({ error: "تعذّر تغيير صورة الحساب. قد يرفض واتساب العملية أو تكون الجلسة غير جاهزة." });
  }
});

app.get("/schedule", async (_request, response) => {
  try {
    response.set("Cache-Control", "no-store").json({ schedule: await readSchedule() });
  } catch {
    response.status(503).json({ error: "تعذّرت قراءة الجدولة." });
  }
});

app.put("/schedule", async (request, response) => {
  const intervalMinutes = Number(request.body?.intervalMinutes);
  const mode = request.body?.mode === "random" ? "random" : "sequential";
  const enabled = request.body?.enabled !== false;
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 60 || intervalMinutes > 43200) {
    return response.status(400).json({ error: "الفاصل يجب أن يكون من ساعة واحدة إلى 30 يومًا." });
  }
  const quiet = request.body?.quietHours || {};
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (quiet.enabled && (!timePattern.test(quiet.start || "") || !timePattern.test(quiet.end || ""))) {
    return response.status(400).json({ error: "أوقات فترة الهدوء غير صالحة." });
  }
  try {
    if (enabled && (!socket || status.connection !== "connected")) {
      return response.status(409).json({ error: "اربط حساب واتساب قبل تشغيل الجدولة." });
    }
    if (enabled && !(await readPhotoIndex()).length) {
      return response.status(409).json({ error: "ارفع صورة واحدة على الأقل قبل تشغيل الجدولة." });
    }
    const current = await readSchedule();
    const schedule = {
      enabled,
      intervalMinutes,
      mode,
      quietHours: { enabled: !!quiet.enabled, start: quiet.start || "23:00", end: quiet.end || "07:00" },
      lastPhotoId: current?.lastPhotoId || null,
      lastRunAt: current?.lastRunAt || null,
      lastError: null,
      nextAt: Date.now() + intervalMinutes * 60000
    };
    await saveSchedule(schedule);
    response.set("Cache-Control", "no-store").json({ ok: true, schedule });
  } catch {
    response.status(503).json({ error: "تعذّر حفظ الجدولة على السيرفر." });
  }
});

app.delete("/schedule", async (_request, response) => {
  try {
    const current = await readSchedule();
    if (current) await saveSchedule({ ...current, enabled: false });
    else await saveSchedule({ enabled: false, intervalMinutes: 60, mode: "sequential", nextAt: 0 });
    response.json({ ok: true });
  } catch {
    response.status(503).json({ error: "تعذّر إيقاف الجدولة." });
  }
});

app.post("/schedule/tick", async (_request, response) => {
  try {
    const result = await runScheduledProfileUpdate();
    response.set("Cache-Control", "no-store").json(result);
  } catch {
    response.status(502).json({ error: "فشل تنفيذ تغيير صورة واتساب المجدول." });
  }
});

app.all("*", (_request, response) => {
  response.status(404).json({ error: "This WhatsApp backend endpoint is not implemented." });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", async () => {
  console.log(`NEXUS WhatsApp multi-tenant backend listening on ${port}`);
  try {
    const result = await restoreTenantSessions();
    console.log(`Restored ${result.restored} tenant WhatsApp session(s).`);
  } catch {
    console.error("Tenant WhatsApp session restoration failed.");
  }
});
