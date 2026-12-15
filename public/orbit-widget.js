(() => {
  "use strict";
  if (window.__NEXUS_ORBIT_WIDGET__) return;
  window.__NEXUS_ORBIT_WIDGET__ = true;

  // Set this after creating the Render service, e.g. https://nexus-orbit-ai.onrender.com
  const API = (window.NEXUS_ORBIT_API || document.querySelector('meta[name="nexus-orbit-api"]')?.content || "").replace(/\/$/, "");
  const root = document.createElement("div");
  root.id = "nexus-orbit-root";
  root.innerHTML = `
    <style>
      #nexus-orbit-root{--orbit-gold:#d7a84f;--orbit-violet:#8b6ef2;--orbit-mint:#5fd6a8;--orbit-bg:#10111a;--orbit-panel:#171925;--orbit-line:#ffffff20;--orbit-text:#f5f3ee;--orbit-muted:#a5a3b1;direction:rtl;font-family:Cairo,system-ui,sans-serif;color:var(--orbit-text)}
      #orbit-launch{position:fixed;z-index:9998;bottom:22px;left:22px;width:60px;height:60px;border:1px solid #b69aff77;border-radius:20px;background:linear-gradient(145deg,#8b6ef2,#49329d);color:#fff;font-size:25px;box-shadow:0 12px 35px #0007;cursor:pointer;transition:transform .2s}
      #orbit-launch:hover{transform:translateY(-3px) rotate(-4deg)}
      #orbit-panel{position:fixed;z-index:9999;left:22px;bottom:94px;width:min(390px,calc(100vw - 28px));height:min(620px,calc(100dvh - 125px));display:none;grid-template-rows:auto 1fr auto;background:var(--orbit-bg);border:1px solid #8b6ef255;border-radius:20px;overflow:hidden;box-shadow:0 24px 80px #0009}
      #orbit-panel.open{display:grid;animation:orbit-in .18s ease-out}
      @keyframes orbit-in{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
      .orbit-head{display:flex;align-items:center;gap:11px;padding:14px 15px;background:linear-gradient(110deg,#1b1930,#171925);border-bottom:1px solid var(--orbit-line)}
      .orbit-logo{width:39px;height:39px;border-radius:13px;display:grid;place-items:center;background:linear-gradient(145deg,#a78bfa,#5940bd);font-size:20px}
      .orbit-title{font-size:13px;font-weight:900}.orbit-status{font-size:10px;color:var(--orbit-mint);margin-top:3px}
      .orbit-close{margin-inline-start:auto;background:#ffffff0c;border:1px solid var(--orbit-line);border-radius:9px;color:#fff;width:32px;height:32px;cursor:pointer}
      .orbit-body{padding:15px;overflow:auto;display:flex;flex-direction:column;gap:12px;scroll-behavior:smooth}
      .orbit-welcome{font-size:12px;line-height:1.9;color:#d8d4e3;background:#ffffff08;border:1px solid var(--orbit-line);padding:12px;border-radius:14px}
      .orbit-quick{display:grid;grid-template-columns:1fr 1fr;gap:7px}
      .orbit-quick button{background:#ffffff08;border:1px solid var(--orbit-line);border-radius:11px;padding:10px 7px;color:#e9e4f5;font:600 11px inherit;cursor:pointer}
      .orbit-quick button:hover{border-color:#8b6ef2aa;background:#8b6ef21a}
      .orbit-msg{max-width:92%;padding:10px 12px;border-radius:13px;font-size:12px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere}
      .orbit-msg.user{align-self:flex-start;background:#29233d;border:1px solid #8b6ef233}
      .orbit-msg.bot{align-self:flex-end;background:#1b2029;border:1px solid #5fd6a833}
      .orbit-compose{padding:11px;border-top:1px solid var(--orbit-line);background:#151621}
      .orbit-inputrow{display:flex;gap:7px;align-items:end}
      #orbit-input{flex:1;min-width:0;resize:none;max-height:110px;min-height:42px;border:1px solid var(--orbit-line);border-radius:12px;background:#0e0f17;color:white;padding:10px;font:12px inherit;outline:none}
      #orbit-send{width:43px;height:42px;border:0;border-radius:12px;background:linear-gradient(145deg,#8b6ef2,#5940bd);color:#fff;font-size:17px;cursor:pointer}
      #orbit-send:disabled{opacity:.5;cursor:wait}
      .orbit-foot{font-size:9px;color:var(--orbit-muted);margin-top:7px;text-align:center}
      .orbit-error{color:#ffb3b3}
      @media(max-width:480px){#orbit-launch{bottom:15px;left:15px;width:55px;height:55px;border-radius:18px}#orbit-panel{left:10px;bottom:80px;width:calc(100vw - 20px);height:min(650px,calc(100dvh - 100px));border-radius:17px}}
      @media(prefers-reduced-motion:reduce){#orbit-launch,#orbit-panel{animation:none;transition:none}}
    </style>
    <button id="orbit-launch" type="button" aria-label="افتح مساعد NEXUS ORBIT" aria-expanded="false">✧</button>
    <section id="orbit-panel" aria-label="NEXUS ORBIT AI" aria-live="polite">
      <header class="orbit-head"><div class="orbit-logo">✧</div><div><div class="orbit-title">NEXUS ORBIT AI</div><div class="orbit-status" id="orbit-status">● مساعد المنصة</div></div><button class="orbit-close" id="orbit-close" type="button" aria-label="إغلاق">×</button></header>
      <div class="orbit-body" id="orbit-body">
        <div class="orbit-welcome">أهلاً بك! أنا ORBIT، مساعد NEXUS. أقدر أساعدك في استخدام الموقع، البرمجة، الدراسة، أو إرسال رسالة للدعم.</div>
        <div class="orbit-quick">
          <button type="button" data-prompt="عرّفني بأقسام موقع NEXUS وروابطها">استكشف الموقع</button>
          <button type="button" data-prompt="ساعدني في مشكلة تقنية بالموقع">مساعدة تقنية</button>
          <button type="button" data-prompt="أريد مساعدة في البرمجة">مساعد برمجي</button>
          <button type="button" data-support="1">تواصل مع الدعم</button>
        </div>
      </div>
      <form class="orbit-compose" id="orbit-form"><div class="orbit-inputrow"><textarea id="orbit-input" rows="1" maxlength="6000" placeholder="اكتب رسالتك إلى ORBIT..." aria-label="رسالتك"></textarea><button id="orbit-send" type="submit" aria-label="إرسال">➤</button></div><div class="orbit-foot">NEXUS ORBIT • مساعد المنصة الذكي</div></form>
    </section>
    <section id="orbit-support" style="display:none;position:fixed;z-index:10000;inset:0;background:#0009;place-items:center;padding:16px">
      <form id="orbit-support-form" style="width:min(420px,100%);background:#171925;border:1px solid #8b6ef255;border-radius:18px;padding:18px;display:grid;gap:10px">
        <strong>تواصل مع فريق NEXUS</strong>
        <input name="name" maxlength="80" placeholder="الاسم (اختياري)" style="padding:11px;border-radius:9px;background:#0e0f17;border:1px solid #ffffff22;color:white">
        <input name="email" type="email" maxlength="160" placeholder="البريد الإلكتروني (اختياري)" style="padding:11px;border-radius:9px;background:#0e0f17;border:1px solid #ffffff22;color:white">
        <select name="category" style="padding:11px;border-radius:9px;background:#0e0f17;border:1px solid #ffffff22;color:white"><option value="technical">مشكلة تقنية</option><option value="suggestion">اقتراح</option><option value="account">الحساب</option><option value="other">أخرى</option></select>
        <textarea name="message" required minlength="5" maxlength="4000" rows="4" placeholder="اكتب رسالتك..." style="padding:11px;border-radius:9px;background:#0e0f17;border:1px solid #ffffff22;color:white"></textarea>
        <div style="display:flex;gap:8px"><button type="submit" style="flex:1;padding:11px;border:0;border-radius:9px;background:#8b6ef2;color:white">إرسال الرسالة</button><button type="button" id="orbit-support-cancel" style="padding:11px;border:1px solid #ffffff22;border-radius:9px;background:transparent;color:white">إلغاء</button></div>
        <small id="orbit-support-result" style="color:#5fd6a8"></small>
      </form>
    </section>`;
  document.body.appendChild(root);

  const $ = (id) => root.querySelector("#" + id);
  const panel = $("orbit-panel"), body = $("orbit-body"), input = $("orbit-input");
  const history = [];
  function openPanel(open) {
    panel.classList.toggle("open", open);
    $("orbit-launch").setAttribute("aria-expanded", String(open));
    if (open) input.focus();
  }
  function addMessage(text, role, extraClass = "") {
    const node = document.createElement("div");
    node.className = "orbit-msg " + role + (extraClass ? " " + extraClass : "");
    node.textContent = text;
    body.appendChild(node);
    body.scrollTop = body.scrollHeight;
    return node;
  }
  async function ask(text) {
    const message = text.trim();
    if (!message) return;
    addMessage(message, "user");
    input.value = "";
    $("orbit-send").disabled = true;
    const pending = addMessage("ORBIT بيجهز الرد...", "bot");
    if (!API) {
      pending.textContent = "البوت جاهز من ناحية الواجهة، لكن عنوان خدمة Render لم يُضف بعد. بعد نشر خدمة Python، أضف رابطها في متغير NEXUS_ORBIT_API داخل إعداد الموقع.";
      $("orbit-send").disabled = false;
      return;
    }
    try {
      const response = await fetch(API + "/api/v1/chat", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({message, history: history.slice(-12), language: document.documentElement.lang === "en" ? "en" : "ar"})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "تعذر إكمال الطلب.");
      pending.textContent = data.answer || "لم يصل رد نصي.";
      history.push({role:"user",content:message},{role:"assistant",content:pending.textContent});
      history.splice(0, Math.max(0, history.length - 12));
      $("orbit-status").textContent = data.mode === "gemini" ? "● الذكاء الاصطناعي متصل" : "● وضع الإعداد";
    } catch (error) {
      pending.textContent = error.message || "تعذر الاتصال بخدمة ORBIT.";
      pending.classList.add("orbit-error");
    } finally {
      $("orbit-send").disabled = false;
      body.scrollTop = body.scrollHeight;
    }
  }
  $("orbit-launch").addEventListener("click", () => openPanel(!panel.classList.contains("open")));
  $("orbit-close").addEventListener("click", () => openPanel(false));
  $("orbit-form").addEventListener("submit", event => {event.preventDefault();ask(input.value);});
  input.addEventListener("keydown", event => {if(event.key === "Enter" && !event.shiftKey){event.preventDefault();$("orbit-form").requestSubmit();}});
  root.querySelectorAll("[data-prompt]").forEach(button => button.addEventListener("click", () => ask(button.dataset.prompt)));
  root.querySelector("[data-support]").addEventListener("click", () => {$("orbit-support").style.display="grid";});
  $("orbit-support-cancel").addEventListener("click", () => {$("orbit-support").style.display="none";});
  $("orbit-support-form").addEventListener("submit", async event => {
    event.preventDefault();
    const result = $("orbit-support-result");
    if (!API) {result.textContent = "خدمة Render لم تُربط بعد."; return;}
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    try {
      const response = await fetch(API + "/api/v1/support", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "تعذر إرسال الرسالة.");
      result.textContent = "تم الاستلام. رقم المتابعة: #" + data.ticket_id;
      event.currentTarget.reset();
    } catch (error) {result.textContent = error.message;result.style.color="#ffb3b3";}
  });
  fetch(API + "/health").then(r => r.ok ? r.json() : null).then(data => {
    if (data?.ok) $("orbit-status").textContent = "● خدمة ORBIT متصلة";
  }).catch(() => {});
})();
