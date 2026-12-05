import { saveSetting, getSetting } from "./storage.js";
let rules = [];
const $ = (selector) => document.querySelector(selector);
function render() {
  const box = $("#rules");
  box.replaceChildren();
  if (!rules.length) { box.innerHTML = '<div class="empty">لا توجد قواعد حتى الآن.</div>'; return; }
  rules.forEach((rule, index) => {
    const row = document.createElement("div"); row.className = "rule";
    const content = document.createElement("div");
    const title = document.createElement("b"); title.textContent = "عند: " + rule.trigger;
    const reply = document.createElement("small"); reply.textContent = "الرد: " + rule.reply;
    const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "حذف";
    remove.addEventListener("click", async () => { rules.splice(index, 1); await saveSetting("replyRules", rules); render(); });
    content.append(title, reply); row.append(content, remove); box.append(row);
  });
}
export async function initializeReplies() {
  rules = await getSetting("replyRules", []);
  render();
  $("#addRule").addEventListener("click", async () => {
    const trigger = $("#trigger").value.trim(), reply = $("#reply").value.trim();
    if (!trigger || !reply) { $("#trigger").focus(); return; }
    if (rules.length >= 100) { alert("وصلت إلى الحد الأقصى وهو 100 قاعدة."); return; }
    rules.push({ trigger, reply });
    await saveSetting("replyRules", rules);
    $("#trigger").value = ""; $("#reply").value = ""; render();
  });
}
