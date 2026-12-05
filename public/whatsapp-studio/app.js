import { initializePhotos } from "./photo-library.js";
import { initializeScheduler } from "./scheduler.js";
import { initializeReplies } from "./quick-replies.js";
const $ = (selector) => document.querySelector(selector);
document.querySelectorAll(".tab").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab === button));
  ["photos","replies","security"].forEach((id) => $("#" + id).classList.toggle("hidden", id !== button.dataset.tab));
}));
try {
  await Promise.all([initializePhotos(), initializeScheduler(), initializeReplies()]);
} catch (error) {
  console.error("WhatsApp Studio initialization failed:", error);
  const notice = document.createElement("p");
  notice.className = "notice";
  notice.textContent = "تعذر تحميل البيانات المحلية. تأكد من تفعيل التخزين في المتصفح ثم أعد تحميل الصفحة.";
  document.querySelector(".hero").append(notice);
}
