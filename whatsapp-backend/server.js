import express from "express";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import makeWASocket, { DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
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
app.use(express.json({ limit: "32kb" }));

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
  const now = date.getHours() * 60 + date.getMinutes();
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

    // No message, chat, or contact listeners are registered.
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
    stage: "encrypted-auth-and-connection",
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
  const timePattern = /^([01]\\d|2[0-3]):[0-5]\\d$/;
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
  console.log(`NEXUS WhatsApp backend listening on ${port}`);
  try {
    if (await getAutoConnectPreference() && await hasSavedCredentials()) {
      await startConnection();
    }
  } catch {
    status.lastError = "تعذّرت استعادة جلسة واتساب المحفوظة.";
  }
});
