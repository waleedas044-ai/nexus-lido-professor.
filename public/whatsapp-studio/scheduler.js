(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const UNITS = { minute: 1, hour: 60, day: 1440 };
  let active = null;

  async function api(path, options = {}) {
    const response = await fetch("/api/whatsapp/" + path, {
      ...options, credentials: "same-origin", cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.replace("/admin.html?next=%2Fwhatsapp-studio.html");
      throw new Error("جارٍ تحويلك إلى دخول المالك ثم العودة إلى الاستوديو.");
    }
    if (!response.ok) throw new Error(data.error || "تعذّر تنفيذ الجدولة.");
    return data;
  }

  function say(text) { $("#timerStatus").textContent = text; }

  function buildControls() {
    const box = document.createElement("div");
    box.className = "row";
    box.innerHTML = `<div class="field"><label for="schedMode">ترتيب الصور</label><select id="schedMode"><option value="sequential">بالترتيب</option><option value="random">عشوائي</option></select></div>
      <div class="field"><label for="quietOn">فترة الهدوء</label><label style="display:flex;gap:8px;align-items:center;padding:12px 0"><input id="quietOn" type="checkbox" style="width:auto"> إيقاف التغيير ليلًا</label></div>
      <div class="field"><label for="quietStart">من</label><input id="quietStart" type="time" value="23:00"></div>
      <div class="field"><label for="quietEnd">إلى</label><input id="quietEnd" type="time" value="07:00"></div>`;
    $("#previewStart").closest(".row").before(box);
    $("#previewStart").textContent = "تشغيل الجدولة الفعلية";
    $("#previewStop").textContent = "إيقاف الجدولة";
    $("#previewStop").disabled = true;
    $("#previewStart").addEventListener("click", start);
    $("#previewStop").addEventListener("click", stop);
    ["schedMode","quietOn","quietStart","quietEnd"].forEach(id => {
      $("#" + id).addEventListener("change", () => {
        $("#quietStart").disabled = $("#quietEnd").disabled = !$("#quietOn").checked;
      });
    });
    $("#quietStart").disabled = $("#quietEnd").disabled = true;
  }

  function intervalMinutes() {
    const amount = Math.max(1, Math.min(9999, Number($("#amount").value) || 1));
    const minutes = amount * (UNITS[$("#unit").value] || 1);
    if (!Number.isInteger(minutes) || minutes < 60 || minutes > 43200) {
      throw new Error("الفاصل المسموح من ساعة إلى 30 يومًا.");
    }
    return minutes;
  }

  function formatDate(value) {
    return value ? new Date(value).toLocaleString("ar-EG") : "—";
  }

  async function refresh() {
    try {
      const data = await api("schedule");
      active = data.schedule;
      $("#previewStop").disabled = !active?.enabled;
      $("#previewStart").disabled = !!active?.enabled;
      if (active) {
        const next = active.nextAt ? formatDate(active.nextAt) : "بانتظار التنفيذ";
        say(active.enabled
          ? "الجدولة مفعّلة على السيرفر. التحديث التالي: " + next +
            (active.lastRunAt ? " · آخر تحديث: " + formatDate(active.lastRunAt) : "") +
            (active.lastError ? " · " + active.lastError : "") +
            " · تعمل حتى عند إغلاق المتصفح."
          : "الجدولة متوقفة على السيرفر.");
        if (active.intervalMinutes) {
          $("#amount").value = active.intervalMinutes % 1440 === 0 ? active.intervalMinutes / 1440 :
            active.intervalMinutes % 60 === 0 ? active.intervalMinutes / 60 : active.intervalMinutes;
          $("#unit").value = active.intervalMinutes % 1440 === 0 ? "day" :
            active.intervalMinutes % 60 === 0 ? "hour" : "minute";
        }
        if (active.mode) $("#schedMode").value = active.mode;
        if (active.quietHours) {
          $("#quietOn").checked = !!active.quietHours.enabled;
          $("#quietStart").value = active.quietHours.start || "23:00";
          $("#quietEnd").value = active.quietHours.end || "07:00";
          $("#quietStart").disabled = $("#quietEnd").disabled = !$("#quietOn").checked;
        }
      } else {
        say("لا توجد جدولة فعّالة. اختر الفاصل ثم شغّل الجدولة.");
      }
    } catch (error) { say(error.message); }
  }

  async function start() {
    const photos = Number($("#count").textContent) || 0;
    if (!photos) return say("ارفع صورة واحدة على الأقل قبل تشغيل الجدولة.");
    try {
      const interval = intervalMinutes();
      $("#previewStart").disabled = true;
      say("جارٍ حفظ الجدولة على السيرفر…");
      const data = await api("schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          intervalMinutes: interval,
          mode: $("#schedMode").value,
          quietHours: {
            enabled: $("#quietOn").checked,
            start: $("#quietStart").value || "23:00",
            end: $("#quietEnd").value || "07:00"
          }
        })
      });
      active = data.schedule;
      await refresh();
      say("تم حفظ الجدولة على السيرفر. أول تغيير بعد " + formatDate(active.nextAt) + ". لا تحتاج إبقاء الصفحة مفتوحة.");
    } catch (error) {
      say(error.message);
      $("#previewStart").disabled = false;
    }
  }

  async function stop() {
    $("#previewStop").disabled = true;
    try {
      await api("schedule", { method: "DELETE" });
      active = null;
      $("#previewStart").disabled = false;
      say("تم إيقاف الجدولة على السيرفر.");
    } catch (error) {
      say(error.message);
      $("#previewStop").disabled = false;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const libraryPanel = document.querySelectorAll("#photos > .panel")[1];
    const label = libraryPanel?.querySelector(".sub");
    if (label) label.textContent = "حدد الفاصل؛ السيرفر يحدّث صورة واتساب تلقائيًا حتى عند إغلاق المتصفح. الحد الأدنى ساعة واحدة.";
    buildControls();
    refresh();
    setInterval(() => { if (document.visibilityState === "visible") refresh(); }, 30000);
  });
})();