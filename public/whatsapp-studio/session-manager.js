(() => {
  "use strict";
  const API = "https://professor-lido-api.waleedas044.workers.dev";
  const $ = (selector) => document.querySelector(selector);
  const form = $("#sessionAuthForm");
  if (!form) return;
  let mode = "login";
  const message = (text, error = false) => {
    const node = $("#sessionMessage");
    node.textContent = text;
    node.classList.toggle("session-error", error);
  };
  async function request(path, options = {}) {
    const response = await fetch(API + path, {
      ...options, credentials: "include", cache: "no-store",
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) throw new Error(data.error || "تعذر إتمام الطلب.");
    return data;
  }
  function showAccount(user) {
    $("#sessionAccount").classList.remove("hidden");
    form.classList.add("hidden");
    $("#sessionUserName").textContent = user.display_name || "حساب NEXUS";
    $("#sessionUserEmail").textContent = user.email || "";
  }
  function showLogin() {
    $("#sessionAccount").classList.add("hidden");
    form.classList.remove("hidden");
    $("#sessionList").innerHTML = '<div class="empty">سجّل الدخول لعرض الجلسات.</div>';
  }
  const date = (value) => new Date(Number(value) * 1000).toLocaleString("ar-EG");
  async function loadSessions() {
    const box = $("#sessionList");
    box.replaceChildren();
    const data = await request("/api/auth/sessions");
    if (!data.sessions || !data.sessions.length) {
      box.innerHTML = '<div class="empty">لا توجد جلسات نشطة.</div>';
      return;
    }
    data.sessions.forEach((session) => {
      const row = document.createElement("div");
      row.className = "rule session-row";
      const info = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = session.current ? "هذا الجهاز · الجلسة الحالية" : "جلسة جهاز آخر";
      const details = document.createElement("small");
      details.textContent = "آخر نشاط: " + date(session.last_seen_at) + " · تنتهي: " + date(session.expires_at) +
        (session.user_agent ? " · " + session.user_agent.slice(0, 100) : "");
      info.append(title, details);
      row.append(info);
      if (!session.current) {
        const revoke = document.createElement("button");
        revoke.type = "button";
        revoke.textContent = "إلغاء الجلسة";
        revoke.addEventListener("click", async () => {
          if (!confirm("هل تريد إلغاء هذه الجلسة؟")) return;
          try {
            await request("/api/auth/sessions/revoke", { method: "POST", body: JSON.stringify({ session_id: session.id }) });
            await loadSessions();
            message("تم إلغاء الجلسة المحددة.");
          } catch (error) { message(error.message, true); }
        });
        row.append(revoke);
      } else {
        const badge = document.createElement("span");
        badge.className = "green";
        badge.textContent = "نشطة";
        row.append(badge);
      }
      box.append(row);
    });
  }
  async function refresh() {
    try {
      const data = await request("/api/auth/me");
      showAccount(data.user);
      await loadSessions();
      message("الجلسة نشطة ومحفوظة على هذا المتصفح.");
    } catch (_) {
      showLogin();
      message("سجّل الدخول بحساب NEXUS ID لبدء جلسة آمنة.");
    }
  }
  $("#sessionMode").addEventListener("click", () => {
    mode = mode === "login" ? "register" : "login";
    $("#sessionNameField").classList.toggle("hidden", mode !== "register");
    $("#sessionName").required = mode === "register";
    $("#sessionPassword").minLength = mode === "register" ? 12 : 1;
    $("#sessionPassword").autocomplete = mode === "register" ? "new-password" : "current-password";
    $("#sessionSubmit").textContent = mode === "register" ? "إنشاء حساب" : "تسجيل الدخول";
    $("#sessionMode").textContent = mode === "register" ? "لدي حساب بالفعل" : "إنشاء حساب";
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = $("#sessionSubmit");
    submit.disabled = true;
    const email = $("#sessionEmail").value.trim();
    const password = $("#sessionPassword").value;
    const display_name = $("#sessionName").value.trim();
    try {
      const data = await request(mode === "login" ? "/api/auth/login" : "/api/auth/register", {
        method: "POST",
        body: JSON.stringify(mode === "login" ? { email, password } : { email, password, display_name })
      });
      $("#sessionPassword").value = "";
      showAccount(data.user);
      await loadSessions();
      message("تم تسجيل الدخول. ستظل الجلسة محفوظة لمدة تصل إلى 30 يومًا.");
    } catch (error) {
      message(error.message, true);
    } finally { submit.disabled = false; }
  });
  $("#refreshSessions").addEventListener("click", async () => {
    try { await loadSessions(); message("تم تحديث قائمة الجلسات."); }
    catch (error) { message(error.message, true); }
  });
  $("#logoutCurrentSession").addEventListener("click", async () => {
    try {
      await request("/api/auth/logout", { method: "POST", body: "{}" });
      showLogin();
      message("تم تسجيل الخروج من هذا الجهاز.");
    } catch (error) { message(error.message, true); }
  });
  $("#logoutAllSessions").addEventListener("click", async () => {
    if (!confirm("سيتم تسجيل الخروج من كل الأجهزة. هل تريد المتابعة؟")) return;
    try {
      await request("/api/auth/logout-all", { method: "POST", body: "{}" });
      showLogin();
      message("تم إلغاء جميع الجلسات. سجّل الدخول مجددًا عند الحاجة.");
    } catch (error) { message(error.message, true); }
  });
  document.addEventListener("DOMContentLoaded", refresh);
})();