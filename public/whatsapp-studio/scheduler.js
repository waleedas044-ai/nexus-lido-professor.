import { nextPhoto, photoCount } from "./photo-library.js";
import { saveSetting, getSetting } from "./storage.js";
let timer = null;
let dueAt = 0;
const $ = (selector) => document.querySelector(selector);
const units = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
function stop() {
  if (timer) clearTimeout(timer);
  timer = null;
  dueAt = 0;
  $("#timerStatus").textContent = "المعاينة متوقفة. لا يتم تغيير صورة واتساب الفعلية.";
}
function tick() {
  if (!photoCount()) { stop(); return; }
  nextPhoto();
  dueAt = Date.now() + getInterval();
  $("#timerStatus").textContent = "المعاينة تعمل داخل هذه الصفحة. الموعد التالي: " + new Date(dueAt).toLocaleString("ar-EG") + ".";
  timer = setTimeout(tick, getInterval());
}
function getInterval() {
  const amount = Math.max(1, Number($("#amount").value) || 1);
  return amount * (units[$("#unit").value] || units.minute);
}
export async function initializeScheduler() {
  const saved = await getSetting("schedule", null);
  if (saved) { $("#amount").value = saved.amount; $("#unit").value = saved.unit; }
  $("#amount").addEventListener("change", persist);
  $("#unit").addEventListener("change", persist);
  $("#previewStart").addEventListener("click", async () => {
    if (!photoCount()) { $("#timerStatus").textContent = "أضف صورة واحدة على الأقل أولًا."; return; }
    stop();
    await persist();
    const interval = getInterval();
    dueAt = Date.now() + interval;
    $("#timerStatus").textContent = "بدأت المعاينة. يجب إبقاء الصفحة مفتوحة؛ لا يتم تغيير واتساب.";
    timer = setTimeout(tick, interval);
  });
  $("#previewStop").addEventListener("click", stop);
  window.addEventListener("beforeunload", stop);
}
async function persist() {
  await saveSetting("schedule", { amount: Math.max(1, Number($("#amount").value) || 1), unit: $("#unit").value });
}
