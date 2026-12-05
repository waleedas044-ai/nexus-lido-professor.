import express from "express";
import makeWASocket, { DisconnectReason } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import {
  createPersistentAuthState,
  hasSavedCredentials,
  getAutoConnectPreference,
  setAutoConnectPreference,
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
