(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const gallery = $("#gallery");
  const input = $("#files");
  const MAX_PHOTOS = 500;
  let photos = [];
  let selectedId = null;
  let busy = false;

  async function api(path, options = {}) {
    const response = await fetch(window.NEXUS_WHATSAPP_API.url(path), {
      ...options,
      credentials: "include",
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.NEXUS_WHATSAPP_API.requireLogin();
      throw new Error("جارٍ تحويلك إلى دخول المالك ثم العودة إلى الاستوديو.");
    }
    if (!response.ok) throw new Error(data.error || "تعذّر تنفيذ العملية.");
    return data;
  }

  function message(text) {
    const node = $("#libMsg") || $("#timerStatus");
    if (node) node.textContent = text;
  }

  function draw() {
    gallery.replaceChildren();
    if (!photos.length) {
      gallery.innerHTML = '<div class="empty">مكتبة السيرفر فارغة. ارفع أول صورة.</div>';
    }
    for (const photo of photos) {
      const card = document.createElement("div");
      card.className = "photo";
      card.style.outline = photo.id === selectedId ? "2px solid var(--gold)" : "none";
      const img = document.createElement("img");
      img.crossOrigin = "use-credentials";
      img.src = window.NEXUS_WHATSAPP_API.url("photos/" + encodeURIComponent(photo.id));
      img.alt = photo.name;
      img.loading = "lazy";
      const name = document.createElement("small");
      name.textContent = photo.name;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";
      del.title = "حذف الصورة من السيرفر";
      del.addEventListener("click", async (event) => {
        event.stopPropagation();
        if (!confirm("حذف الصورة من مكتبة السيرفر؟")) return;
        try {
          await api("photos/" + photo.id, { method: "DELETE" });
          photos = photos.filter(item => item.id !== photo.id);
          if (selectedId === photo.id) selectedId = photos[0]?.id || null;
          draw();
          message("تم حذف الصورة من التخزين المشفّر.");
        } catch (error) { message(error.message); }
      });
      card.addEventListener("click", () => { selectedId = photo.id; draw(); });
      card.append(img, name, del);
      gallery.append(card);
    }
    $("#count").textContent = String(photos.length);
    const current = photos.find(item => item.id === selectedId) || photos[0];
    if (current) {
      selectedId = current.id;
      $("#currentPhoto").crossOrigin = "use-credentials";
      $("#currentPhoto").src = window.NEXUS_WHATSAPP_API.url("photos/" + encodeURIComponent(current.id));
      $("#photoName").textContent = current.name;
      $("#photoCount").textContent = "محفوظة على السيرفر · " + Math.round(current.size / 1024) + " KB";
      $("#index").textContent = (photos.findIndex(item => item.id === current.id) + 1) + " / " + photos.length;
    } else {
      $("#currentPhoto").removeAttribute("src");
      $("#photoName").textContent = "لا توجد صورة محددة";
      $("#photoCount").textContent = "0 صورة";
      $("#index").textContent = "—";
    }
    document.dispatchEvent(new CustomEvent("nexus:photos-changed", { detail: { count: photos.length } }));
  }

  async function load() {
    try {
      const data = await api("photos");
      photos = Array.isArray(data.photos) ? data.photos : [];
      if (!photos.some(item => item.id === selectedId)) selectedId = photos[0]?.id || null;
      draw();
    } catch (error) { message(error.message); }
  }

  async function upload(files) {
    if (busy) return;
    busy = true;
    input.disabled = true;
    let added = 0;
    try {
      for (const file of Array.from(files)) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          message("تم تخطي " + file.name + ": صيغة غير مدعومة.");
          continue;
        }
        if (file.size > 15 * 1024 * 1024) {
          message("تم تخطي " + file.name + ": الحد الأقصى 15MB.");
          continue;
        }
        if (photos.length >= MAX_PHOTOS) throw new Error("وصلت المكتبة إلى 500 صورة.");
        message("يرفع السيرفر ويعالج الصورة: " + file.name);
        const result = await api("photos", {
          method: "POST",
          headers: { "Content-Type": file.type, "X-File-Name": encodeURIComponent(file.name).slice(0, 160) },
          body: file
        });
        photos.push(result.photo);
        selectedId = result.photo.id;
        added++;
        draw();
      }
      message("اكتمل الرفع والمعالجة على السيرفر. أُضيفت " + added + " صورة.");
    } catch (error) { message(error.message); }
    finally { busy = false; input.disabled = false; input.value = ""; }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const libraryPanel = document.querySelectorAll("#photos > .panel")[1];
    const title = libraryPanel?.querySelector("h2");
    const note = libraryPanel?.querySelector(".sub");
    if (title) title.textContent = "مكتبة صور الملف الشخصي على السيرفر";
    if (note) note.textContent = "حتى 500 صورة. تُرفع إلى السيرفر، وتُقصّ وتُحوّل إلى JPEG ثم تُحفظ مشفّرة.";
    const uploadLabel = $(".upload span");
    if (uploadLabel) uploadLabel.textContent = "JPG / PNG / WEBP · حتى 15MB للصورة · معالجة وحفظ على السيرفر";
    input.addEventListener("change", () => upload(input.files));
    const uploadBox = $(".upload");
    uploadBox.addEventListener("dragover", event => { event.preventDefault(); uploadBox.classList.add("dragging"); });
    uploadBox.addEventListener("dragleave", () => uploadBox.classList.remove("dragging"));
    uploadBox.addEventListener("drop", event => {
      event.preventDefault();
      uploadBox.classList.remove("dragging");
      if (event.dataTransfer.files.length) upload(event.dataTransfer.files);
    });
    const clear = $("#clearPhotos");
    clear.textContent = "تحديث المكتبة";
    clear.addEventListener("click", event => { event.stopImmediatePropagation(); load(); }, true);
    const preview = $("#currentPhoto").closest(".panel");
    const apply = document.createElement("button");
    apply.className = "btn primary";
    apply.type = "button";
    apply.textContent = "تعيين كصورة واتساب الآن";
    apply.style.marginTop = "12px";
    apply.addEventListener("click", async () => {
      if (!selectedId) return message("اختر صورة أولًا.");
      if (!confirm("سيتم تغيير صورة حساب واتساب المرتبط الآن. هل تريد المتابعة؟")) return;
      apply.disabled = true;
      message("جارٍ إرسال الصورة إلى واتساب…");
      try {
        await api("profile-picture/" + selectedId, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        message("أكد السيرفر نجاح طلب تغيير صورة الحساب.");
      } catch (error) { message(error.message); }
      finally { apply.disabled = false; }
    });
    preview.append(apply);
    load();
  });
})();