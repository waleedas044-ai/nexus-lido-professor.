(() => {
  "use strict";
  const API = "https://professor-lido-api.waleedas044.workers.dev";
  const $ = (selector) => document.querySelector(selector);
  const form = $("#sessionAuthForm");
  if (!form) return;

  let mode = "login";
  const submit = $("#sessionSubmit");
  const passwordInput = $("#sessionPassword");
  const emailInput = $("#sessionEmail");

  function message(text, error = false) {
    const node = $("#sessionMessage");
    node.textContent = text;
    node.classList.toggle("session-error", error);
  }

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetch(API + path, {
        ...options,
        credentials: "include",
        cache: "no-store",
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {})
        }
      });
    } catch (_) {
      throw new Error("تعذّر الاتصال بخادم NEXUS. افحص اتصال الإنترنت، ثم حدّث الصفحة. إذا استمر الخطأ فقد يحتاج اتصال الخادم إلى ضبط.");
    }

    let data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) {
      const error = new Error(data.error || "تعذّر إتمام الطلب. حاول مرة أخرى.");
      error.status = response.status;
      throw error;
    }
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
    if (!Array.isArray(data.sessions) || !data.sessions.length) {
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
          revoke.disabled = true;
          try {
            await request("/api/auth/sessions/revoke", {
              method: "POST",
              body: JSON.stringify({ session_id: session.id })
            });
            await loadSessions();
            message("تم إلغاء الجلسة المحددة.");
          } catch (error) {
            message(error.message, true);
            revoke.disabled = false;
          }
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
      message("أهلًا بك، جلستك نشطة.");
      try {
        await loadSessions();
      } catch (_) {
        $("#sessionList").innerHTML = '<div class="empty">تعذّر تحميل الأجهزة الآن. اضغط «تحديث الأجهزة» للمحاولة مجددًا.</div>';
      }
    } catch (error) {
      showLogin();
      if (error.status === 401) {
        message("سجّل الدخول بحساب NEXUS ID للمتابعة.");
      } else {
        message(error.message, true);
      }
    }
  }

  $("#sessionMode").addEventListener("click", () => {
    mode = mode === "login" ? "register" : "login";
    passwordInput.minLength = mode === "register" ? 12 : 1;
    passwordInput.autocomplete = mode === "register" ? "new-password" : "current-password";
    passwordInput.placeholder = mode === "register" ? "12 حرفًا على الأقل" : "كلمة مرور NEXUS ID";
    submit.textContent = mode === "register" ? "إنشاء الحساب" : "تسجيل الدخول";
    $("#sessionMode").textContent = mode === "register" ? "لدي حساب بالفعل" : "إنشاء حساب";
    $("#sessionHint").textContent = mode === "register"
      ? "أدخل بريدك وكلمة مرور من 12 حرفًا على الأقل. سننشئ اسمك تلقائيًا من بريدك."
      : "استخدم بريدك وكلمة مرور NEXUS ID.";
    message(mode === "register" ? "إنشاء حساب NEXUS ID جديد." : "تسجيل الدخول إلى حسابك.");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    if (mode === "register" && password.length < 12) {
      message("كلمة المرور عند إنشاء الحساب يجب أن تكون 12 حرفًا على الأقل.", true);
      passwordInput.focus();
      return;
    }

    submit.disabled = true;
    submit.textContent = mode === "login" ? "جارٍ تسجيل الدخول…" : "جارٍ إنشاء الحساب…";
    try {
      const display_name = (email.split("@")[0] || "NEXUS").slice(0, 80);
      const data = await request(mode === "login" ? "/api/auth/login" : "/api/auth/register", {
        method: "POST",
        body: JSON.stringify(mode === "login" ? { email, password } : { email, password, display_name })
      });
      passwordInput.value = "";
      showAccount(data.user);
      message(mode === "login" ? "تم تسجيل الدخول بنجاح." : "تم إنشاء حسابك بنجاح.");
      try {
        await loadSessions();
      } catch (_) {
        $("#sessionList").innerHTML = '<div class="empty">تم تسجيل الدخول، لكن تعذّر تحميل قائمة الأجهزة. جرّب تحديثها.</div>';
      }
    } catch (error) {
      message(error.message, true);
    } finally {
      submit.disabled = false;
      submit.textContent = mode === "login" ? "تسجيل الدخول" : "إنشاء الحساب";
    }
  });

  $("#refreshSessions").addEventListener("click", async () => {
    try { await loadSessions(); message("تم تحديث قائمة الأجهزة."); }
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

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refresh, { once: true });
  } else {
    refresh();
  }
})();