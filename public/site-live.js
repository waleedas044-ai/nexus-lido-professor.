/* ============================================================
   Professor Lido — site-live.js
   ضعه في الصفحة الرئيسية:  <script src="/site-live.js" defer></script>
   - يسجّل الزيارة (IP يُسجَّل في الخادم + بصمة الجهاز)
   - يتحدّث تلقائيًا كل 15 ثانية بإعدادات اللوحة (عنوان/وصف/إعلان/صيانة/خدمات)
   - لإخفاء خدمة:  <section data-feature="featureStudio">…</section>
   ============================================================ */
(() => {
  "use strict";
  const POLL_MS = 15000;
  let current = null, timer = null;
  const listeners = [];

  async function fingerprint() {
    try {
      const c = document.createElement("canvas"); c.width = 220; c.height = 40;
      const x = c.getContext("2d"); x.textBaseline = "top"; x.font = "14px Arial";
      x.fillStyle = "#c12b2e"; x.fillRect(0, 0, 60, 20); x.fillStyle = "#222"; x.fillText("Lido ✓ fp 🔐 " + navigator.userAgent.length, 4, 4);
      let gl = "";
      try { const g = document.createElement("canvas").getContext("webgl"); const e = g && g.getExtension("WEBGL_debug_renderer_info"); gl = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ""; } catch {}
      const raw = [c.toDataURL(), gl, screen.width, screen.height, screen.colorDepth, devicePixelRatio, navigator.language,
        navigator.platform, navigator.hardwareConcurrency, navigator.maxTouchPoints, Intl.DateTimeFormat().resolvedOptions().timeZone].join("|");
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      return [...new Uint8Array(buf)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
    } catch { return "unknown"; }
  }

  /* Markdown آمن → HTML (للصفحات والمنشورات القادمة من اللوحة) */
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = u => /^(https?:\/\/|\/)/i.test(String(u || ""));
  function mdToHtml(src) {
    const lines = esc(src || "").split(/\r?\n/); let out = "", list = false;
    const inline = t => t
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, a, u) => safeUrl(u.replace(/&amp;/g, "&")) ? '<img alt="' + a + '" src="' + u + '" loading="lazy">' : m)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, a, u) => safeUrl(u.replace(/&amp;/g, "&")) ? '<a href="' + u + '" target="_blank" rel="noopener">' + a + "</a>" : m)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>");
    for (const ln of lines) {
      const li = ln.match(/^\s*[-*]\s+(.*)/);
      if (li) { if (!list) { out += "<ul>"; list = true; } out += "<li>" + inline(li[1]) + "</li>"; continue; }
      if (list) { out += "</ul>"; list = false; }
      const h = ln.match(/^(#{1,3})\s+(.*)/);
      if (h) out += "<h" + (h[1].length + 1) + ">" + inline(h[2]) + "</h" + (h[1].length + 1) + ">";
      else if (ln.trim()) out += "<p>" + inline(ln) + "</p>";
    }
    return out + (list ? "</ul>" : "");
  }

  function apply(s) {
    if (s.siteTitle) document.title = s.siteTitle;
    let m = document.querySelector('meta[name="description"]');
    if (!m) { m = document.createElement("meta"); m.name = "description"; document.head.appendChild(m); }
    m.content = s.description || "";

    // الإعلان
    let bar = document.getElementById("lido-announcement");
    if (s.announcement && s.announcement.trim()) {
      if (!bar) {
        bar = document.createElement("div"); bar.id = "lido-announcement"; bar.setAttribute("role", "status");
        bar.style.cssText = "padding:10px 16px;text-align:center;font-weight:700;background:linear-gradient(135deg,#8e151e,#c12b2e);color:#fff4df;font-size:14px;position:relative;z-index:50";
        document.body.prepend(bar);
      }
      bar.textContent = s.announcement;
    } else if (bar) bar.remove();

    // الصيانة
    let mt = document.getElementById("lido-maintenance");
    if (s.maintenance) {
      if (!mt) {
        mt = document.createElement("div"); mt.id = "lido-maintenance";
        mt.style.cssText = "padding:8px 16px;text-align:center;background:#f0b429;color:#2a2018;font-weight:700;font-size:13px";
        mt.textContent = "🛠 الموقع في وضع الصيانة — بعض الخدمات متوقفة مؤقتًا.";
        document.body.prepend(mt);
      }
    } else if (mt) mt.remove();
    document.documentElement.classList.toggle("lido-maintenance", !!s.maintenance);

    // الخدمات
    document.querySelectorAll("[data-feature]").forEach(n => {
      const on = s[n.dataset.feature] !== false && !(s.maintenance && n.dataset.feature === "featureChat");
      n.hidden = !on;
    });
  }

  async function poll() {
    if (document.hidden) return;
    try {
      const r = await fetch("/api/public/settings", { cache: "no-store" });
      if (!r.ok) return;
      const s = await r.json();
      const changed = JSON.stringify(s) !== JSON.stringify(current);
      current = s;
      if (changed) { apply(s); listeners.forEach(f => { try { f(s); } catch {} }); }
    } catch { /* offline: نحاول في الدورة التالية */ }
  }

  async function track() {
    try {
      const fp = await fingerprint();
      window.__lidoFP = fp;
      fetch("/api/track", {
        method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fp, path: location.pathname, lang: navigator.language, screen: screen.width + "x" + screen.height,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone
        })
      }).catch(() => {});
    } catch {}
  }

  /* لإرسال البصمة مع طلبات الشات (لتفعيل حظر البصمة): headers["X-Lido-FP"] = Lido.fp */
  window.Lido = {
    get settings() { return current; },
    get fp() { return window.__lidoFP || "unknown"; },
    onChange(f) { listeners.push(f); if (current) f(current); },
    md: mdToHtml,
    refresh: poll
  };

  /* نموذج التواصل: Lido.sendMessage({name, contact, message}) → يظهر في صندوق الرسائل */
  window.Lido.sendMessage = async (data) => {
    const r = await fetch("/api/contact", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, fp: window.__lidoFP || "unknown", lang: navigator.language })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.error || "تعذر إرسال الرسالة");
    return true;
  };
  /* نبضة "متصل الآن" كل 45 ثانية */
  setInterval(() => {
    if (document.hidden || !window.__lidoFP) return;
    fetch("/api/track", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fp: window.__lidoFP, ping: true }) }).catch(() => {});
  }, 45000);

  poll(); track();
  timer = setInterval(poll, POLL_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
})();
