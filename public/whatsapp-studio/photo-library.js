(() => {
  "use strict";
  /* مكتبة الصور: ترتيب بالسحب/الأزرار، بحث، تحديد متعدد، حذف جماعي، منع التكرار. محلي بالكامل (IndexedDB). */
  const DB_NAME = "nexus-whatsapp-studio-photos", ORDER_KEY = "nexus-wa-studio-photo-order";
  const CUR_KEY = "nexus-wa-studio-photo-current";
  const MAX_PHOTOS = 500, MAX_BYTES = 15 * 1024 * 1024, TYPES = ["image/jpeg", "image/png", "image/webp"];
  const $ = (s) => document.querySelector(s);
  const log = (t) => { if (window.nexusLog) window.nexusLog(t); };
  let dbPromise, records = [], currentId = null, query = "", dragId = null;
  const urls = new Map(), selected = new Set();

  /* ---------- قاعدة البيانات ---------- */
  function openDB() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB غير مدعوم"));
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("photos")) r.result.createObjectStore("photos", { keyPath: "id" }); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbPromise;
  }
  async function run(mode, action) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("photos", mode);
      try { action(tx.objectStore("photos")); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("تعذر حفظ الصور"));
    });
  }
  const saveOrder = () => { try { localStorage.setItem(ORDER_KEY, JSON.stringify(records.map((r) => r.id))); } catch (_) {} };
  function sortByOrder() {
    let order = [];
    try { order = JSON.parse(localStorage.getItem(ORDER_KEY)) || []; } catch (_) {}
    const pos = new Map(order.map((id, i) => [id, i]));
    records.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9 + a.createdAt) - (pos.has(b.id) ? pos.get(b.id) : 1e9 + b.createdAt));
  }
  const urlOf = (r) => { if (!urls.has(r.id)) urls.set(r.id, URL.createObjectURL(r.blob)); return urls.get(r.id); };
  function dropUrl(id) { if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } }

  /* ---------- واجهة الأدوات ---------- */
  function buildToolbar() {
    const bar = document.createElement("div");
    bar.className = "row"; bar.style.marginTop = "14px";
    bar.innerHTML = `<div class="field"><label for="photoSearch">بحث بالاسم</label><input id="photoSearch" type="search" placeholder="اسم الصورة…"></div>
      <button class="btn" id="selAll" type="button">تحديد الكل</button>
      <button class="btn" id="selNone" type="button">إلغاء التحديد</button>
      <button class="btn" id="moveFirst" type="button">نقل للبداية</button>
      <button class="btn" id="delSel" type="button">حذف المحدد</button>`;
    const msg = document.createElement("p");
    msg.className = "sub"; msg.id = "libMsg"; msg.setAttribute("aria-live", "polite");
    $("#gallery").before(bar, msg);
    $("#photoSearch").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); draw(); });
    $("#selAll").addEventListener("click", () => { visible().forEach((r) => selected.add(r.id)); draw(); });
    $("#selNone").addEventListener("click", () => { selected.clear(); draw(); });
    $("#moveFirst").addEventListener("click", () => {
      if (!selected.size) return;
      records = [...records.filter((r) => selected.has(r.id)), ...records.filter((r) => !selected.has(r.id))];
      saveOrder(); log("نُقلت " + selected.size + " صورة إلى البداية"); draw();
    });
    $("#delSel").addEventListener("click", async () => {
      if (!selected.size || !confirm("حذف " + selected.size + " صورة محددة؟")) return;
      await removeIds([...selected]);
    });
  }
  const say = (t) => { const m = $("#libMsg"); if (m) m.textContent = t; };
  const visible = () => records.filter((r) => !query || r.name.toLowerCase().includes(query));

  /* ---------- العرض ---------- */
  function showCurrent() {
    let i = records.findIndex((r) => r.id === currentId);
    if (i < 0 && records.length) { i = 0; currentId = records[0].id; }
    if (!records.length) {
      $("#currentPhoto").removeAttribute("src");
      $("#photoName").textContent = "لا توجد صورة محددة";
      $("#photoCount").textContent = "0 صورة";
      $("#index").textContent = "—";
      return;
    }
    $("#currentPhoto").src = urlOf(records[i]);
    $("#photoName").textContent = records[i].name;
    $("#photoCount").textContent = (i + 1) + " من " + records.length + " · معاينة محلية";
    $("#index").textContent = (i + 1) + " / " + records.length;
    try { localStorage.setItem(CUR_KEY, currentId); } catch (_) {}
  }

  function card(record, canDrag) {
    const el = document.createElement("div");
    el.className = "photo"; el.tabIndex = 0;
    el.style.outline = selected.has(record.id) ? "2px solid var(--gold)" : record.id === currentId ? "2px solid var(--violet)" : "none";
    el.draggable = canDrag;
    const img = document.createElement("img");
    img.src = urlOf(record); img.alt = record.name; img.loading = "lazy";
    const remove = document.createElement("button");
    remove.type = "button"; remove.textContent = "×"; remove.title = "حذف الصورة"; remove.setAttribute("aria-label", "حذف " + record.name);
    remove.addEventListener("click", (e) => { e.stopPropagation(); removeIds([record.id]); });
    const nav = document.createElement("div");
    nav.style.cssText = "position:absolute;bottom:4px;left:4px;right:4px;display:flex;justify-content:space-between;gap:4px";
    [["›", -1, "تقديم"], ["‹", 1, "تأخير"]].forEach(([sym, d, label]) => {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = sym; b.title = label; b.setAttribute("aria-label", label + " " + record.name);
      b.style.cssText = "position:static;width:25px;height:25px";
      b.addEventListener("click", (e) => { e.stopPropagation(); move(record.id, d); });
      nav.append(b);
    });
    el.addEventListener("click", (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || selected.size) {
        selected.has(record.id) ? selected.delete(record.id) : selected.add(record.id);
      } else currentId = record.id;
      draw();
    });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.click(); } });
    if (canDrag) {
      el.addEventListener("dragstart", (e) => { dragId = record.id; e.dataTransfer.effectAllowed = "move"; el.style.opacity = ".4"; });
      el.addEventListener("dragend", () => { dragId = null; el.style.opacity = "1"; });
      el.addEventListener("dragover", (e) => { if (dragId) e.preventDefault(); });
      el.addEventListener("drop", (e) => {
        e.preventDefault();
        if (!dragId || dragId === record.id) return;
        const from = records.findIndex((r) => r.id === dragId), to = records.findIndex((r) => r.id === record.id);
        const [m] = records.splice(from, 1); records.splice(to, 0, m);
        dragId = null; saveOrder(); draw();
      });
    }
    el.append(img, remove, nav);
    return el;
  }

  function move(id, delta) {
    const i = records.findIndex((r) => r.id === id), j = i + delta;
    if (i < 0 || j < 0 || j >= records.length) return;
    [records[i], records[j]] = [records[j], records[i]];
    saveOrder(); draw();
  }

  function draw() {
    const gallery = $("#gallery");
    gallery.replaceChildren();
    const list = visible();
    if (!records.length) gallery.innerHTML = '<div class="empty">لم تتم إضافة صور بعد.</div>';
    else if (!list.length) gallery.innerHTML = '<div class="empty">لا توجد صور تطابق البحث.</div>';
    else list.forEach((r) => gallery.append(card(r, !query)));
    $("#count").textContent = String(records.length);
    say(selected.size ? "المحدد: " + selected.size + " صورة" : query ? "عرض " + list.length + " من " + records.length + " (الترتيب بالسحب متوقف أثناء البحث)" : records.length ? "اسحب الصورة لإعادة ترتيبها، أو اضغط Ctrl للتحديد المتعدد." : "");
    showCurrent();
    document.dispatchEvent(new CustomEvent("nexus:photos-changed", { detail: { count: records.length } }));
  }

  /* ---------- العمليات ---------- */
  async function removeIds(ids) {
    try {
      await run("readwrite", (st) => ids.forEach((id) => st.delete(id)));
      ids.forEach((id) => { dropUrl(id); selected.delete(id); });
      records = records.filter((r) => !ids.includes(r.id));
      saveOrder(); draw();
    } catch (e) { say("تعذر الحذف: " + e.message); }
  }

  async function addFiles(fileList) {
    const all = Array.from(fileList);
    const known = new Set(records.map((r) => r.name + "|" + r.size));
    const skipped = { type: 0, big: 0, dup: 0 };
    const files = [];
    for (const f of all) {
      if (!TYPES.includes(f.type)) skipped.type++;
      else if (f.size > MAX_BYTES) skipped.big++;
      else if (known.has(f.name + "|" + f.size)) skipped.dup++;
      else { known.add(f.name + "|" + f.size); files.push(f); }
    }
    const room = Math.max(0, MAX_PHOTOS - records.length);
    const take = files.slice(0, room);
    let added = 0;
    for (const file of take) {
      const record = { id: crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2), name: file.name, type: file.type, size: file.size, blob: file, createdAt: Date.now() };
      try { await run("readwrite", (st) => st.put(record)); records.push(record); added++; }
      catch (e) { say("توقف الحفظ: مساحة التخزين أو صلاحيات المتصفح. " + e.message); break; }
    }
    saveOrder(); draw();
    if (added) log("أُضيفت " + added + " صورة");
    const notes = [];
    if (files.length > room) notes.push((files.length - room) + " تجاوزت الحد الأقصى (500)");
    if (skipped.type) notes.push(skipped.type + " بصيغة غير مدعومة");
    if (skipped.big) notes.push(skipped.big + " أكبر من 15MB");
    if (skipped.dup) notes.push(skipped.dup + " مكررة");
    say("أُضيفت " + added + " صورة" + (notes.length ? " · تم تخطي: " + notes.join("، ") : ""));
  }

  /* ---------- التشغيل ---------- */
  document.addEventListener("DOMContentLoaded", async () => {
    try {
      const db = await openDB();
      records = await new Promise((res, rej) => { const q = db.transaction("photos").objectStore("photos").getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      sortByOrder();
      try { currentId = localStorage.getItem(CUR_KEY); } catch (_) {}
      buildToolbar();
      draw();
      $("#files").addEventListener("change", async (e) => { await addFiles(e.target.files); e.target.value = ""; });
      $("#clearPhotos").addEventListener("click", async () => {
        if (!records.length || !confirm("هل تريد مسح كل الصور المحفوظة؟")) return;
        try {
          await run("readwrite", (st) => st.clear());
          urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear(); selected.clear();
          records = []; currentId = null; saveOrder(); draw(); log("مُسحت كل الصور");
        } catch (e) { say("تعذر المسح: " + e.message); }
      });
      document.addEventListener("nexus:photo-next", (e) => {
        if (!records.length) return;
        if (e.detail && e.detail.random && records.length > 1) {
          let id;
          do { id = records[Math.floor(Math.random() * records.length)].id; } while (id === currentId);
          currentId = id;
        } else {
          const i = records.findIndex((r) => r.id === currentId);
          currentId = records[(i + 1) % records.length].id;
        }
        draw();
      });
      const up = $(".upload");
      up.addEventListener("dragover", (e) => { e.preventDefault(); up.classList.add("dragging"); });
      up.addEventListener("dragleave", () => up.classList.remove("dragging"));
      up.addEventListener("drop", async (e) => { e.preventDefault(); up.classList.remove("dragging"); if (e.dataTransfer.files.length) await addFiles(e.dataTransfer.files); });
      window.addEventListener("beforeunload", () => urls.forEach((u) => URL.revokeObjectURL(u)));
    } catch (e) { $("#timerStatus").textContent = "تعذر فتح مكتبة الصور المحلية: " + e.message; }
  });
})();
