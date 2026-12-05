(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const statusNode = $("#waConnectionStatus");
  const messageNode = $("#waConnectionMessage");
  const qrWrap = $("#waQrWrap");
  const qrImage = $("#waQr");
  const connectButton = $("#waConnect");
  const disconnectButton = $("#waDisconnect");
  const logoutButton = $("#waLogout");
  if (!statusNode || !connectButton) return;

  const labels = {
    disconnected: "غير متصل",
    connecting: "جارٍ الاتصال",
    qr: "في انتظار مسح QR",
    connected: "متصل فعليًا"
  };

  function render(data) {
    const state = labels[data.connection] || "حالة غير معروفة";
    statusNode.textContent = state;
    statusNode.className = data.connection === "connected" ? "tag" : "tag cond";
    connectButton.disabled = data.connection === "connected" || data.connection === "connecting";
    disconnectButton.disabled = data.connection !== "connected" && data.connection !== "qr" && data.connection !== "connecting";
    if (logoutButton) logoutButton.disabled = data.connection === "disconnected" && !data.qrDataUrl;
    if (data.qrDataUrl) {
      qrImage.src = data.qrDataUrl;
      qrWrap.hidden = false;
    } else {
      qrImage.removeAttribute("src");
      qrWrap.hidden = true;
    }
    if (data.lastError) messageNode.textContent = data.lastError;
    else if (data.connection === "connected") messageNode.textContent = "تم فتح اتصال واتساب. لا تتم قراءة المحادثات أو جهات الاتصال.";
    else if (data.connection === "qr") messageNode.textContent = "امسح الرمز من تطبيق واتساب على هاتفك لإكمال الربط.";
    else if (data.connection === "connecting") messageNode.textContent = "يتم تجهيز اتصال آمن واستعادة الجلسة إن كانت محفوظة.";
    else messageNode.textContent = "يتطلب الاتصال جلسة مالك NEXUS صالحة مسبقًا؛ لا توجد شاشة دخول منفصلة هنا.";
    document.dispatchEvent(new CustomEvent("nexus:whatsapp-status", { detail: { label: state } }));
  }

  async function request(path, method = "GET") {
    const response = await fetch("/api/whatsapp/" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? "{}" : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.replace("/admin.html?next=%2Fwhatsapp-studio.html");
      throw new Error("جارٍ تحويلك إلى دخول المالك ثم العودة إلى الاستوديو.");
    }
    if (!response.ok) throw new Error(data.error || "تعذّر الاتصال بالخدمة.");
    return data;
  }

  async function refresh() {
    try {
      render(await request("status"));
    } catch (error) {
      statusNode.textContent = "الخدمة غير جاهزة";
      statusNode.className = "tag no";
      messageNode.textContent = error.message;
      qrWrap.hidden = true;
      document.dispatchEvent(new CustomEvent("nexus:whatsapp-status", { detail: { label: "غير جاهز" } }));
    }
  }

  connectButton.addEventListener("click", async () => {
    connectButton.disabled = true;
    messageNode.textContent = "جارٍ بدء الخدمة وطلب رمز QR الحقيقي…";
    try {
      render(await request("connect", "POST"));
      await refresh();
    } catch (error) {
      messageNode.textContent = error.message;
    } finally {
      await refresh();
    }
  });

  disconnectButton.addEventListener("click", async () => {
    disconnectButton.disabled = true;
    try {
      render(await request("disconnect", "POST"));
    } catch (error) {
      messageNode.textContent = error.message;
    } finally {
      await refresh();
    }
  });

  logoutButton?.addEventListener("click", async () => {
    if (!confirm("سيتم فصل الجهاز ومسح مفاتيح الجلسة المحفوظة نهائيًا. هل تريد المتابعة؟")) return;
    logoutButton.disabled = true;
    try {
      render(await request("logout", "POST"));
      messageNode.textContent = "تم مسح الجلسة المحفوظة. يلزم QR جديد عند الربط القادم.";
    } catch (error) {
      messageNode.textContent = error.message;
    } finally {
      await refresh();
    }
  });

  refresh();
  setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, 5000);
})();