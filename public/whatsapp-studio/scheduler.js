(() => {
  "use strict";
  /* معاينة الجدولة: ترتيبي/عشوائي، فترة هدوء، عدّاد تنازلي، واستئناف بعد إعادة تحميل الصفحة. لا يغيّر واتساب الفعلي. */
  const KEY = "nexus-wa-studio-schedule", RUN = "nexus-wa-studio-run";
  const UNITS = { minute: 60000, hour: 3600000, day: 86400000 };
  const MAX_TIMEOUT = 2147000000;
  const $ = (s) => document.querySelector(s);
  const log = (t) => { if (window.nexusLog) window.nexusLog(t); };
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (_) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  let timer = null, ticker = null, dueAt = 0, photoTotal = 0, pendingResume = false;
  const cfg = { mode: "sequential", quiet: false, qStart: "23:00", qEnd: "07:00" };

  const getInterval = () => Math.min(9999, Math.max(1, Number($("#amount").value) || 1)) * (UNITS[$("#unit").value] || UNITS.minute);
  const status = (t) => { $("#timerStatus").textContent = t; };
  const mins = (hhmm) => { const [h, m] = String(hhmm).split(":").map(Number); return (h || 0) * 60 + (m || 0); };

  /* ---------- فترة الهدوء (تدعم الامتداد عبر منتصف الليل) ---------- */
  function inQuiet(date) {
    if (!cfg.quiet) return false;
    const s = mins(cfg.qStart), e = mins(cfg.qEnd), c = date.getHours() * 60 + date.getMinutes();
    if (s === e) return false;
    return s < e ? c >= s && c < e : c >= s || c < e;
  }
  function quietEnd(from) {
    const d = new Date(from), e = mins(cfg.qEnd);
    d.setHours(Math.floor(e / 60), e % 60, 0, 0);
    if (d <= from) d.setDate(d.getDate() + 1);
    return d;
  }

  /* ---------- الحفظ ---------- */
  function persist() {
    write(KEY, {
      amount: Math.min(9999, Math.max(1, Number($("#amount").value) || 1)), unit: $("#unit").value,
      mode: cfg.mode, quiet: cfg.quiet, qStart: cfg.qStart, qEnd: cfg.qEnd
    });
  }
  function readCfg() {
    cfg.mode = $("#schedMode").value === "random" ? "random" : "sequential";
    cfg.quiet = $("#quietOn").checked;
    cfg.qStart = $("#quietStart").value || "23:00";
    cfg.qEnd = $("#quietEnd").value || "07:00";
    $("#quietStart").disabled = $("#quietEnd").disabled = !cfg.quiet;
    persist();
  }

  /* ---------- المؤقت ---------- */
  function fmtLeft(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (d ? d + " ي " : "") + (h || d ? h + " س " : "") + (m || h || d ? m + " د " : "") + x + " ث";
  }
  function updateStatus() {
    if (!dueAt) return;
    const left = dueAt - Date.now();
    const quiet = cfg.quiet && inQuiet(new Date());
    status((quiet ? "فترة هدوء نشطة، الاستئناف " + new Date(dueAt).toLocaleTimeString("ar-EG") + ". " : "المعاينة تعمل ما دامت الصفحة مفتوحة. ") +
      "التالي بعد " + fmtLeft(left) + " (" + new Date(dueAt).toLocaleString("ar-EG") + "). لا يتم تغيير واتساب الفعلي.");
  }
  function arm() {
    clearTimeout(timer);
    timer = setTimeout(() => (Date.now() >= dueAt ? fire() : arm()), Math.min(Math.max(dueAt - Date.now(), 0), MAX_TIMEOUT));
    write(RUN, { running: true, dueAt });
    if (!ticker) ticker = setInterval(updateStatus, 1000);
    updateStatus();
  }
  function fire() {
    if (!photoTotal) { stop("لا توجد صور للمعاينة."); return; }
    const now = new Date();
    if (inQuiet(now)) { dueAt = quietEnd(now).getTime(); arm(); return; }
    document.dispatchEvent(new CustomEvent("nexus:photo-next", { detail: { random: cfg.mode === "random" } }));
    dueAt = Date.now() + getInterval();
    arm();
  }
  function stop(message) {
    clearTimeout(timer); clearInterval(ticker);
    timer = null; ticker = null; dueAt = 0;
    write(RUN, { running: false });
    status(message || "المعاينة متوقفة. لا يتم تغيير صورة واتساب الفعلية.");
  }

  /* ---------- الواجهة ---------- */
  function buildControls() {
    const box = document.createElement("div");
    box.className = "row";
    box.innerHTML = `<div class="field"><label for="schedMode">نمط التبديل</label><select id="schedMode"><option value="sequential">ترتيبي</option><option value="random">عشوائي</option></select></div>
      <div class="field"><label for="quietOn">فترة الهدوء</label><label style="display:flex;gap:8px;align-items:center;padding:12px 0"><input id="quietOn" type="checkbox" style="width:auto"> إيقاف التبديل ليلًا</label></div>
      <div class="field"><label for="quietStart">من</label><input id="quietStart" type="time" value="23:00"></div>
      <div class="field"><label for="quietEnd">إلى</label><input id="quietEnd" type="time" value="07:00"></div>`;
    $("#previewStart").closest(".row").before(box);
    const saved = read(KEY, null);
    if (saved) {
      if (saved.amount) $("#amount").value = Math.min(9999, Math.max(1, Number(saved.amount) || 1));
      if (UNITS[saved.unit]) $("#unit").value = saved.unit;
      if (saved.mode === "random") $("#schedMode").value = "random";
      $("#quietOn").checked = !!saved.quiet;
      if (/^\d\d:\d\d$/.test(saved.qStart)) $("#quietStart").value = saved.qStart;
      if (/^\d\d:\d\d$/.test(saved.qEnd)) $("#quietEnd").value = saved.qEnd;
    }
    ["schedMode", "quietOn", "quietStart", "quietEnd", "amount", "unit"].forEach((id) => $("#" + id).addEventListener("change", readCfg));
    readCfg();
  }

  document.addEventListener("DOMContentLoaded", () => {
    buildControls();
    pendingResume = !!read(RUN, {}).running;
    document.addEventListener("nexus:photos-changed", (e) => {
      photoTotal = e.detail.count;
      if (!photoTotal && timer !== null) { stop("أضف صورة واحدة على الأقل لتشغيل المعاينة."); return; }
      if (pendingResume && photoTotal) {
        pendingResume = false;
        dueAt = Number(read(RUN, {}).dueAt) || Date.now() + getInterval();
        Date.now() >= dueAt ? fire() : arm();
        log("استُؤنفت معاينة الجدولة بعد إعادة تحميل الصفحة");
      }
    });
    $("#previewStart").addEventListener("click", () => {
      if (!photoTotal) { status("أضف صورة واحدة على الأقل أولًا."); return; }
      stop(); readCfg();
      dueAt = Date.now() + getInterval();
      arm();
      log("بدأت معاينة الجدولة (" + (cfg.mode === "random" ? "عشوائي" : "ترتيبي") + ")");
    });
    $("#previewStop").addEventListener("click", () => { stop(); });
    /* المتصفحات تبطئ المؤقتات في التبويب الخلفي؛ نعوّض عند العودة */
    document.addEventListener("visibilitychange", () => { if (!document.hidden && timer !== null && Date.now() >= dueAt) fire(); });
    window.addEventListener("beforeunload", () => { clearTimeout(timer); clearInterval(ticker); });
  });
})();
