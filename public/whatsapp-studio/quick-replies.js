(() => {
  "use strict";
  const KEY = "nexus-wa-studio-reply-rules";
  let rules = [];
  const $ = (selector) => document.querySelector(selector);
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(rules)); }
    catch (_) { alert("تعذر حفظ القواعد في مساحة التخزين المحلية."); }
  }
  function render() {
    const box = $("#rules");
    box.replaceChildren();
    if (!rules.length) { box.innerHTML = '<div class="empty">لا توجد قواعد حتى الآن.</div>'; return; }
    rules.forEach((rule) => {
      const row = document.createElement("div"); row.className = "rule";
      const content = document.createElement("div");
      const title = document.createElement("b"); title.textContent = "عند: " + rule.trigger;
      const reply = document.createElement("small"); reply.textContent = "الرد: " + rule.reply;
      const actions = document.createElement("div");
      const copy = document.createElement("button"); copy.type = "button"; copy.textContent = "نسخ الرد";
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(rule.reply); copy.textContent = "تم النسخ"; }
        catch (_) { alert("تعذر النسخ تلقائيًا؛ يمكنك تحديد نص الرد ونسخه يدويًا."); }
      });
      const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "حذف";
      remove.addEventListener("click", () => {
        rules = rules.filter((item) => item.id !== rule.id);
        persist(); render();
      });
      content.append(title, reply); actions.append(copy, remove); row.append(content, actions); box.append(row);
    });
  }
  document.addEventListener("DOMContentLoaded", () => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
      rules = Array.isArray(saved) ? saved : [];
    } catch (_) { rules = []; }
    render();
    $("#addRule").addEventListener("click", () => {
      const trigger = $("#trigger").value.trim();
      const reply = $("#reply").value.trim();
      if (!trigger || !reply) { $("#trigger").focus(); return; }
      if (rules.length >= 100) { alert("وصلت إلى الحد الأقصى وهو 100 قاعدة."); return; }
      rules.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2), trigger, reply });
      persist(); $("#trigger").value = ""; $("#reply").value = ""; render();
    });
  });
})();