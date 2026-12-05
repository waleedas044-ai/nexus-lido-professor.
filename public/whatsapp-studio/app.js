(() => {
  "use strict";
  /* NEXUS WhatsApp Studio — لوحة التحكم، سجل النشاط، النسخ الاحتياطي، الصلاحيات (محلي بالكامل) */
  const $ = (s, r = document) => r.querySelector(s);
  const LOG = "nexus-wa-studio-activity", RK = "nexus-wa-studio-reply-rules", SK = "nexus-wa-studio-schedule";
  const DB = "nexus-whatsapp-studio-photos", MAX_LOG = 200, MAX_PHOTOS = 500, MAX_RULES = 100;
  let waConnectionLabel = "غير متصل";
  document.addEventListener("nexus:whatsapp-status", (event) => { waConnectionLabel = event.detail?.label || "غير متصل"; renderDash(); });
  const TYPES = ["image/jpeg", "image/png", "image/webp"];
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (_) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (t) => new Date(t).toLocaleString("ar-EG");

  const css = document.createElement("style");
  css.textContent = `.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
  .wide{grid-column:1/-1}.tbl{width:100%;border-collapse:collapse;font-size:13px}
  .tbl th,.tbl td{padding:11px 8px;border-bottom:1px solid var(--line);text-align:start}.tbl th{color:var(--muted);font-size:11px}
  .tag{padding:3px 9px;border-radius:20px;font-size:11px;background:#54d6a01c;color:var(--green)}.tag.no{background:#ef777718;color:#ff9b9b}.tag.cond{background:#d7ad6218;color:var(--gold)}
  .log{max-height:420px;overflow:auto}.toast{margin-top:12px;font-size:12px;color:var(--muted)}.btn:focus-visible,.tab:focus-visible{outline:2px solid var(--gold);outline-offset:2px}`;
  document.head.append(css);

  /* ---------- سجل النشاط ---------- */
  function log(text) {
    const list = read(LOG, []);
    list.unshift({ t: Date.now(), text });
    write(LOG, list.slice(0, MAX_LOG));
    renderLog(); renderDash();
  }
  window.nexusLog = log;

  /* ---------- بناء الأقسام الجديدة ---------- */
  const tabsBox = $(".tabs");
  const footer = $(".foot");
  const extra = [
    ["dashboard", "▦ لوحة التحكم"], ["activity", "☰ سجل النشاط"], ["backup", "⇅ النسخ الاحتياطي"]
  ];
  extra.forEach(([id, label]) => {
    const b = document.createElement("button");
    b.className = "tab"; b.dataset.tab = id; b.textContent = label; b.type = "button";
    tabsBox.append(b);
  });
  const mk = (id, html) => {
    const s = document.createElement("section");
    s.id = id; s.className = "layout hidden"; s.innerHTML = html;
    footer.before(s);
  };
  mk("dashboard", `<div class="panel wide"><h2>لوحة التحكم</h2><p class="sub">ملخص حي لكل ما جهّزته. كل البيانات محفوظة على هذا المتصفح فقط.</p>
    <div class="cards" id="dashCards"></div></div>`);
  mk("activity", `<div class="panel wide"><h2>سجل النشاط</h2><p class="sub">آخر ${MAX_LOG} عملية قمت بها داخل الاستوديو، محفوظة محليًا.</p>
    <div class="row" style="margin-bottom:12px"><button class="btn" id="clearLog" type="button">مسح السجل</button></div>
    <div class="rules log" id="logList" aria-live="polite"></div></div>`);
  mk("backup", `<div class="panel"><h2>نسخة احتياطية</h2><p class="sub">صدّر الصور والقواعد والإعدادات في ملف JSON واحد يمكنك استعادته لاحقًا.</p>
    <div class="row"><button class="btn primary" id="exportBtn" type="button">تصدير نسخة</button></div></div>
    <aside class="panel"><h2>استعادة</h2><p class="sub">الاستعادة تستبدل الصور والقواعد الحالية. يُرفض أي ملف لا يطابق الصيغة.</p>
    <label class="btn" for="importFile" style="display:inline-block">اختر ملف النسخة</label><input id="importFile" type="file" accept="application/json" hidden></aside>
    <div class="toast wide" id="backupMsg" aria-live="polite"></div>`);

  /* جدول الصلاحيات داخل تبويب الحماية */
  const perms = [
    ["إدارة مكتبة الصور", "ok", "مسموح"], ["جدولة معاينة الصور", "ok", "مسموح"], ["إعداد الردود", "ok", "مسموح"],
    ["تغيير صورة واتساب تلقائيًا", "cond", "فقط عبر واجهة رسمية تدعمه"],
    ["إرسال ردود تلقائية", "cond", "فقط عبر واجهة رسمية تدعمه"],
    ["قراءة المحادثات الخاصة", "no", "غير مسموح"], ["قراءة جهات الاتصال", "no", "غير مسموح"],
    ["الوصول إلى كلمات المرور", "no", "غير مسموح"], ["التحكم في بقية الحساب", "no", "غير مسموح"]
  ];
  const sec = $("#security");
  if (sec) {
    const p = document.createElement("div");
    p.className = "panel wide";
    p.innerHTML = `<h2>مصفوفة الصلاحيات</h2><p class="sub">ما يسمح به NEXUS وما يمنعه دائمًا.</p><table class="tbl"><thead><tr><th>الميزة</th><th>الحالة</th></tr></thead><tbody>${
      perms.map(([n, c, l]) => `<tr><td>${esc(n)}</td><td><span class="tag ${c === "ok" ? "" : c}">${esc(l)}</span></td></tr>`).join("")}</tbody></table>`;
    sec.append(p);
  }

  /* ---------- التبويبات (مع دعم لوحة المفاتيح) ---------- */
  const tabs = [...document.querySelectorAll(".tab")];
  const ids = tabs.map((t) => t.dataset.tab);
  function open(id) {
    tabs.forEach((t) => { const on = t.dataset.tab === id; t.classList.toggle("active", on); t.setAttribute("aria-selected", String(on)); });
    ids.forEach((i) => { const s = document.getElementById(i); if (s) s.classList.toggle("hidden", i !== id); });
    if (id === "dashboard") renderDash();
    if (id === "activity") renderLog();
    try { history.replaceState(null, "", "#" + id); } catch (_) {}
  }
  tabs.forEach((t, i) => {
    t.setAttribute("role", "tab");
    t.addEventListener("click", () => open(t.dataset.tab));
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowLeft" ? 1 : e.key === "ArrowRight" ? -1 : 0; /* RTL */
      if (!d) return;
      const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); open(n.dataset.tab);
    });
  });

  /* ---------- لوحة التحكم ---------- */
  function renderDash() {
    const box = $("#dashCards"); if (!box) return;
    const photos = Number($("#count")?.textContent) || 0;
    const rules = read(RK, []).length;
    const sch = read(SK, null);
    const unit = { minute: "دقيقة", hour: "ساعة", day: "يوم" };
    const last = read(LOG, [])[0];
    const cards = [
      [photos + " / " + MAX_PHOTOS, "الصور"], [rules + " / " + MAX_RULES, "قواعد الرد"],
      [sch ? sch.amount + " " + (unit[sch.unit] || "") : "—", "فاصل الجدولة"],
      [waConnectionLabel, "حالة واتساب"], [last ? fmt(last.t) : "—", "آخر نشاط"]
    ];
    box.innerHTML = cards.map(([v, l]) => `<div class="stat"><b style="font-size:17px">${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
  }

  /* ---------- عرض السجل ---------- */
  function renderLog() {
    const box = $("#logList"); if (!box) return;
    const list = read(LOG, []);
    box.innerHTML = list.length
      ? list.map((e) => `<div class="rule"><div><b>${esc(e.text)}</b><small>${esc(fmt(e.t))}</small></div></div>`).join("")
      : '<div class="empty">لا يوجد نشاط مسجل بعد.</div>';
  }

  /* ---------- مراقبة الأحداث لتسجيلها ---------- */
  let lastCount = null;
  document.addEventListener("nexus:photos-changed", (e) => {
    const c = e.detail.count;
    if (lastCount !== null && c !== lastCount) log(c > lastCount ? "أُضيفت " + (c - lastCount) + " صورة" : "حُذفت " + (lastCount - c) + " صورة");
    lastCount = c; renderDash();
  });
  document.addEventListener("nexus:photo-next", () => log("انتقلت المعاينة إلى الصورة التالية"));
  document.addEventListener("DOMContentLoaded", () => {
    let rc = null;
    const rulesBox = $("#rules");
    if (rulesBox) new MutationObserver(() => {
      const n = rulesBox.querySelectorAll(".rule").length;
      if (rc !== null && n !== rc) log(n > rc ? "أُضيفت قاعدة رد" : "حُذفت قاعدة رد");
      rc = n; renderDash();
    }).observe(rulesBox, { childList: true });
    rc = rulesBox ? rulesBox.querySelectorAll(".rule").length : 0;
    $("#previewStart")?.addEventListener("click", () => log("بدأت معاينة الجدولة"));
    $("#previewStop")?.addEventListener("click", () => log("أُوقفت معاينة الجدولة"));
    $("#clearLog")?.addEventListener("click", () => { write(LOG, []); renderLog(); renderDash(); });
    $("#exportBtn")?.addEventListener("click", exportBackup);
    $("#importFile")?.addEventListener("change", importBackup);
    const start = (location.hash || "").slice(1);
    open(ids.includes(start) ? start : "photos");
    renderDash();
  });

  /* ---------- النسخ الاحتياطي ---------- */
  const msg = (t) => { const m = $("#backupMsg"); if (m) m.textContent = t; };
  function openDB() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("photos")) r.result.createObjectStore("photos", { keyPath: "id" }); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  const toURL = (blob) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => rej(f.error); f.readAsDataURL(blob); });

  async function exportBackup() {
    try {
      msg("جارٍ التجهيز…");
      const db = await openDB();
      const rows = await new Promise((res, rej) => { const q = db.transaction("photos").objectStore("photos").getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const photos = [];
      for (const r of rows) photos.push({ id: r.id, name: r.name, type: r.type, size: r.size, createdAt: r.createdAt, data: await toURL(r.blob) });
      const data = { app: "nexus-whatsapp-studio", version: 1, exportedAt: Date.now(), photos, rules: read(RK, []), schedule: read(SK, null), activity: read(LOG, []) };
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      a.download = "nexus-wa-studio-backup-" + new Date().toISOString().slice(0, 10) + ".json";
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      msg("تم التصدير: " + photos.length + " صورة و" + data.rules.length + " قاعدة.");
      log("تم تصدير نسخة احتياطية");
    } catch (err) { msg("تعذر التصدير: " + err.message); }
  }

  async function importBackup(e) {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      if (file.size > 600 * 1024 * 1024) throw new Error("الملف كبير جدًا");
      const d = JSON.parse(await file.text());
      if (d.app !== "nexus-whatsapp-studio" || d.version !== 1) throw new Error("ملف غير متوافق");
      if (!Array.isArray(d.photos) || d.photos.length > MAX_PHOTOS) throw new Error("عدد الصور غير صالح");
      if (!Array.isArray(d.rules) || d.rules.length > MAX_RULES) throw new Error("عدد القواعد غير صالح");
      for (const p of d.photos) if (!TYPES.includes(p.type) || typeof p.data !== "string" || !p.data.startsWith("data:image/")) throw new Error("صورة غير صالحة: " + esc(p.name));
      const rules = d.rules.filter((r) => r && typeof r.trigger === "string" && typeof r.reply === "string")
        .map((r) => ({ id: String(r.id || Math.random().toString(36).slice(2)), trigger: r.trigger.slice(0, 120), reply: r.reply.slice(0, 1000) }));
      if (!confirm("سيتم استبدال الصور والقواعد الحالية. هل تريد المتابعة؟")) return;
      msg("جارٍ الاستعادة…");
      const recs = [];
      for (const p of d.photos) recs.push({ id: String(p.id), name: String(p.name).slice(0, 200), type: p.type, size: p.size, createdAt: Number(p.createdAt) || Date.now(), blob: await (await fetch(p.data)).blob() });
      const db = await openDB();
      await new Promise((res, rej) => {
        const tx = db.transaction("photos", "readwrite"), st = tx.objectStore("photos");
        st.clear(); recs.forEach((r) => st.put(r));
        tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error("أُلغيت العملية"));
      });
      write(RK, rules);
      if (d.schedule && typeof d.schedule === "object") write(SK, { amount: Math.max(1, Number(d.schedule.amount) || 1), unit: ["minute", "hour", "day"].includes(d.schedule.unit) ? d.schedule.unit : "minute" });
      log("تمت استعادة نسخة احتياطية");
      msg("تمت الاستعادة. سيُعاد تحميل الصفحة…");
      setTimeout(() => location.reload(), 900);
    } catch (err) { msg("فشلت الاستعادة: " + err.message); }
  }
})();
