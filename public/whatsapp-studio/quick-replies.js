(() => {
  "use strict";
  const KEY = "nexus-wa-studio-reply-rules";
  let rules = [];
  let saving = false;
  const $ = (selector) => document.querySelector(selector);

  async function api(path, options = {}) {
    const response = await fetch("/api/whatsapp/" + path, {
      ...options,
      credentials: "same-origin",
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.replace("/admin.html?next=%2Fwhatsapp-studio.html");
      throw new Error("جارٍ تحويلك إلى دخول المالك ثم العودة إلى الاستوديو.");
    }
    if (!response.ok) throw new Error(data.error || "تعذّر حفظ قواعد الرد على السيرفر.");
    return data;
  }

  function mirrorRules() {
    try { localStorage.setItem(KEY, JSON.stringify(rules)); } catch (_) {}
  }

  async function persist() {
    if (saving) throw new Error("انتظر انتهاء حفظ التعديل السابق.");
    saving = true;
    try {
      await api("replies", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules })
      });
      mirrorRules();
    } finally {
      saving = false;
    }
  }

  function render() {
    const box = $("#rules");
    box.replaceChildren();
    if (!rules.length) {
      box.innerHTML = '<div class="empty">لا توجد قواعد حتى الآن.</div>';
      return;
    }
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
      remove.addEventListener("click", async () => {
        if (saving) return;
        const previous = rules;
        rules = rules.filter(item => item.id !== rule.id);
        remove.disabled = true;
        try {
          await persist();
          render();
        } catch (error) {
          rules = previous;
          render();
          alert(error.message);
        }
      });
      content.append(title, reply); actions.append(copy, remove); row.append(content, actions); box.append(row);
    });
  }

  async function loadRules() {
    try {
      const remote = await api("replies");
      if (Array.isArray(remote.rules) && remote.rules.length) {
        rules = remote.rules;
      } else {
        let legacy = [];
        try {
          const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
          legacy = Array.isArray(saved) ? saved.filter(item =>
            item && typeof item.id === "string" &&
            typeof item.trigger === "string" && typeof item.reply === "string"
          ).slice(0, 100) : [];
        } catch (_) {}
        rules = legacy;
        if (rules.length) await persist();
      }
      mirrorRules();
      render();
    } catch (error) {
      render();
      alert("تعذّر تحميل قواعد الرد من السيرفر: " + error.message);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    render();
    void loadRules();
    $("#addRule").addEventListener("click", async () => {
      if (saving) return;
      const trigger = $("#trigger").value.trim();
      const reply = $("#reply").value.trim();
      if (!trigger || !reply) { $("#trigger").focus(); return; }
      if (rules.length >= 100) { alert("وصلت إلى الحد الأقصى وهو 100 قاعدة."); return; }
      const previous = rules;
      rules = [...rules, {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2),
        trigger: trigger.slice(0, 120),
        reply: reply.slice(0, 1000)
      }];
      $("#addRule").disabled = true;
      try {
        await persist();
        $("#trigger").value = "";
        $("#reply").value = "";
        render();
      } catch (error) {
        rules = previous;
        render();
        alert(error.message);
      } finally {
        $("#addRule").disabled = false;
      }
    });
  });
})();