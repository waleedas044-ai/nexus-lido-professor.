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
  const togglePassword = $("#toggleSessionPassword");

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
      throw new Error("تعذّر الوصول إلى خادم الحسابات. قد يكون الخادم متوقفًا أو إعداد النطاقات غير مكتمل. حاول بعد قليل.");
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
      message("أهلًا بك، تم التحقق من جلستك.");
      try {
        await loadSessions();
      } catch (_) {
        $("#sessionList").innerHTML = '<div class="empty">تعذّر تحميل الأجهزة الآن. اضغط «تحديث الأجهزة» للمحاولة مجددًا.</div>';
      }
    } catch (error) {
      showLogin();
      if (error.status === 401) {
        message("أدخل بريدك وكلمة مرورك للمتابعة.");
      } else {
        message(error.message, true);
      }
    }
  }

  function setMode(nextMode) {
    mode = nextMode;
    const registering = mode === "register";
    passwordInput.minLength = registering ? 12 : 1;
    passwordInput.autocomplete = registering ? "new-password" : "current-password";
    passwordInput.placeholder = registering ? "12 حرفًا على الأقل" : "أدخل كلمة المرور";
    submit.textContent = registering ? "إنشاء حسابي" : "تسجيل الدخول";
    $("#sessionMode").textContent = registering ? "لدي حساب بالفعل" : "إنشاء حساب جديد";
    $("#passwordHint").textContent = registering
      ? "اختر كلمة مرور من 12 حرفًا على الأقل. لن تحتاج إلى إدخال اسم منفصل."
      : "استخدم كلمة مرور حساب NEXUS ID.";
    passwordInput.value = "";
    message(registering ? "إنشاء حساب جديد في NEXUS." : "تسجيل الدخول إلى حسابك.");
  }

  $("#sessionMode").addEventListener("click", () => {
    setMode(mode === "login" ? "register" : "login");
  });

  togglePassword.addEventListener("click", () => {
    const visible = passwordInput.type === "password";
    passwordInput.type = visible ? "text" : "password";
    togglePassword.textContent = visible ? "إخفاء" : "إظهار";
    togglePassword.setAttribute("aria-pressed", String(visible));
    togglePassword.setAttribute("aria-label", visible ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;
    if (mode === "register" && password.length < 12) {
      message("اختر كلمة مرور لا تقل عن 12 حرفًا.", true);
      passwordInput.focus();
      return;
    }
    if (!email || !password) {
      message("أدخل البريد الإلكتروني وكلمة المرور.", true);
      return;
    }

    submit.disabled = true;
    $("#sessionMode").disabled = true;
    submit.textContent = mode === "login" ? "جارٍ تسجيل الدخول…" : "جارٍ إنشاء الحساب…";
    try {
      const data = await request(mode === "login" ? "/api/auth/login" : "/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password })
      });
      passwordInput.value = "";
      showAccount(data.user);
      message(mode === "login" ? "تم تسجيل الدخول بنجاح." : "تم إنشاء حسابك بنجاح.");
      try {
        await loadSessions();
      } catch (_) {
        $("#sessionList").innerHTML = '<div class="empty">تم الدخول، لكن تعذّر تحميل قائمة الأجهزة. جرّب تحديثها.</div>';
      }
    } catch (error) {
      message(error.message, true);
    } finally {
      submit.disabled = false;
      $("#sessionMode").disabled = false;
      submit.textContent = mode === "login" ? "تسجيل الدخول" : "إنشاء حسابي";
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
