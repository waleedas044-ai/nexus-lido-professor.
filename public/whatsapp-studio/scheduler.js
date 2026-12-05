(() => {
  "use strict";
  let timer = null;
  let dueAt = 0;
  let photoTotal = 0;
  const MAX_TIMEOUT = 2147000000;
  const $ = (selector) => document.querySelector(selector);
  const units = { minute: 60000, hour: 3600000, day: 86400000 };
  const KEY = "nexus-wa-studio-schedule";
  function getInterval() {
    const amount = Math.max(1, Number($("#amount").value) || 1);
    return amount * (units[$("#unit").value] || units.minute);
  }
  function stop(message) {
    if (timer !== null) clearTimeout(timer);
    timer = null; dueAt = 0;
    $("#timerStatus").textContent = message || "المعاينة متوقفة. لا يتم تغيير صورة واتساب الفعلية.";
  }
  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        amount: Math.max(1, Number($("#amount").value) || 1),
        unit: $("#unit").value
      }));
    } catch (_) {}
  }
  function scheduleRemaining() {
    const remaining = dueAt - Date.now();
    if (remaining > 0) { timer = setTimeout(scheduleRemaining, Math.min(remaining, MAX_TIMEOUT)); return; }
    if (!photoTotal) { stop("لا توجد صور للمعاينة."); return; }
    document.dispatchEvent(new CustomEvent("nexus:photo-next"));
    dueAt = Date.now() + getInterval();
    $("#timerStatus").textContent = "المعاينة تعمل ما دامت الصفحة مفتوحة. الموعد التالي: " + new Date(dueAt).toLocaleString("ar-EG") + ".";
    scheduleRemaining();
  }
  document.addEventListener("DOMContentLoaded", () => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "null");
      if (saved) { $("#amount").value = saved.amount || 1; $("#unit").value = saved.unit || "minute"; }
    } catch (_) {}
    $("#amount").addEventListener("change", persist);
    $("#unit").addEventListener("change", persist);
    photoTotal = Number($("#count").textContent) || 0;
    document.addEventListener("nexus:photos-changed", (event) => {
      photoTotal = event.detail.count;
      if (!photoTotal && timer !== null) stop("أضف صورة واحدة على الأقل لتشغيل المعاينة.");
    });
    $("#previewStart").addEventListener("click", () => {
      if (!photoTotal) { $("#timerStatus").textContent = "أضف صورة واحدة على الأقل أولًا."; return; }
      stop("تم بدء المعاينة.");
      persist();
      dueAt = Date.now() + getInterval();
      $("#timerStatus").textContent = "بدأت المعاينة. اترك الصفحة مفتوحة؛ لا يتم تغيير واتساب.";
      scheduleRemaining();
    });
    $("#previewStop").addEventListener("click", () => stop());
    window.addEventListener("beforeunload", () => stop());
  });
})();