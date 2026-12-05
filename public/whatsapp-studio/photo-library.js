(() => {
  "use strict";
  const DB_NAME = "nexus-whatsapp-studio-photos";
  const MAX_PHOTOS = 500;
  let dbPromise;
  let records = [];
  let urls = [];
  let currentIndex = 0;
  const $ = (selector) => document.querySelector(selector);
  function openDB() {
    if (!("indexedDB" in window)) return Promise.reject(new Error("IndexedDB غير مدعوم"));
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("photos")) request.result.createObjectStore("photos", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }
  async function transact(mode, action) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("photos", mode);
      const store = tx.objectStore("photos");
      let result;
      try { result = action(store); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("تعذر حفظ الصور"));
    });
  }
  function releaseUrls() { urls.forEach(URL.revokeObjectURL); urls = []; }
  function announce() {
    document.dispatchEvent(new CustomEvent("nexus:photos-changed", { detail: { count: records.length } }));
  }
  function showCurrent() {
    if (!records.length) {
      $("#currentPhoto").removeAttribute("src");
      $("#photoName").textContent = "لا توجد صورة محددة";
      $("#photoCount").textContent = "0 صورة";
      $("#index").textContent = "—";
      return;
    }
    currentIndex = ((currentIndex % records.length) + records.length) % records.length;
    $("#currentPhoto").src = urls[currentIndex];
    $("#photoName").textContent = records[currentIndex].name;
    $("#photoCount").textContent = (currentIndex + 1) + " من " + records.length + " · معاينة محلية";
    $("#index").textContent = (currentIndex + 1) + " / " + records.length;
  }
  function draw() {
    const gallery = $("#gallery");
    gallery.replaceChildren();
    if (!records.length) {
      gallery.innerHTML = '<div class="empty">لم تتم إضافة صور بعد.</div>';
    } else {
      records.forEach((record) => {
        const card = document.createElement("div");
        card.className = "photo";
        const image = document.createElement("img");
        image.src = urls[records.indexOf(record)];
        image.alt = record.name;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.title = "حذف الصورة";
        remove.addEventListener("click", async () => {
          try {
            await transact("readwrite", (store) => store.delete(record.id));
            const index = records.findIndex((item) => item.id === record.id);
            if (index >= 0) {
              URL.revokeObjectURL(urls[index]);
              records.splice(index, 1);
              urls.splice(index, 1);
              if (currentIndex >= records.length) currentIndex = Math.max(0, records.length - 1);
            }
            draw();
          } catch (error) { alert("تعذر حذف الصورة: " + error.message); }
        });
        card.append(image, remove);
        gallery.append(card);
      });
    }
    $("#count").textContent = String(records.length);
    showCurrent();
    announce();
  }
  async function addFiles(fileList) {
    const files = Array.from(fileList).filter((file) => ["image/jpeg", "image/png", "image/webp"].includes(file.type));
    const room = Math.max(0, MAX_PHOTOS - records.length);
    if (files.length > room) alert("يمكنك إضافة " + room + " صورة إضافية فقط (الحد الأقصى 500).");
    for (const file of files.slice(0, room)) {
      const record = { id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()), name: file.name, type: file.type, size: file.size, blob: file, createdAt: Date.now() };
      try {
        await transact("readwrite", (store) => store.put(record));
        records.push(record);
        urls.push(URL.createObjectURL(file));
      } catch (error) {
        alert("توقف حفظ الصور بسبب مساحة التخزين أو صلاحيات المتصفح: " + error.message);
        break;
      }
    }
    draw();
  }
  document.addEventListener("DOMContentLoaded", async () => {
    try {
      const db = await openDB();
      records = await new Promise((resolve, reject) => {
        const request = db.transaction("photos").objectStore("photos").getAll();
        request.onsuccess = () => resolve(request.result.sort((a, b) => a.createdAt - b.createdAt));
        request.onerror = () => reject(request.error);
      });
      urls = records.map((record) => URL.createObjectURL(record.blob));
      draw();
      $("#files").addEventListener("change", async (event) => {
        await addFiles(event.target.files);
        event.target.value = "";
      });
      $("#clearPhotos").addEventListener("click", async () => {
        if (!records.length || !confirm("هل تريد مسح كل الصور المحفوظة؟")) return;
        try {
          await transact("readwrite", (store) => store.clear());
          releaseUrls(); records = []; currentIndex = 0; draw();
        } catch (error) { alert("تعذر مسح الصور: " + error.message); }
      });
      document.addEventListener("nexus:photo-next", () => {
        if (!records.length) return;
        currentIndex = (currentIndex + 1) % records.length;
        showCurrent();
      });
      const upload = document.querySelector(".upload");
      upload.addEventListener("dragover", (event) => { event.preventDefault(); upload.classList.add("dragging"); });
      upload.addEventListener("dragleave", () => upload.classList.remove("dragging"));
      upload.addEventListener("drop", async (event) => {
        event.preventDefault(); upload.classList.remove("dragging");
        await addFiles(event.dataTransfer.files);
      });
      window.addEventListener("beforeunload", releaseUrls);
    } catch (error) {
      $("#timerStatus").textContent = "تعذر فتح مكتبة الصور المحلية: " + error.message;
    }
  });
})();