import { putPhoto, getPhotos, deletePhoto, clearPhotos } from "./storage.js";
const MAX_PHOTOS = 500;
let records = [];
let urls = [];
let currentIndex = 0;
const $ = (selector) => document.querySelector(selector);
function releaseUrls() { urls.forEach((url) => URL.revokeObjectURL(url)); urls = []; }
function draw() {
  const gallery = $("#gallery");
  gallery.replaceChildren();
  if (!records.length) {
    gallery.innerHTML = '<div class="empty">لم تتم إضافة صور بعد.</div>';
    $("#currentPhoto").removeAttribute("src");
    $("#photoName").textContent = "لا توجد صورة محددة";
    $("#photoCount").textContent = "0 صورة";
    $("#count").textContent = "0";
    $("#index").textContent = "—";
    return;
  }
  records.forEach((record, index) => {
    const card = document.createElement("div");
    card.className = "photo";
    const image = document.createElement("img");
    image.src = urls[index];
    image.alt = record.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "حذف الصورة";
    remove.addEventListener("click", async () => {
      await deletePhoto(record.id);
      records.splice(index, 1);
      urls.splice(index, 1).forEach((url) => URL.revokeObjectURL(url));
      currentIndex = records.length ? currentIndex % records.length : 0;
      draw();
    });
    card.append(image, remove);
    gallery.append(card);
  });
  $("#count").textContent = String(records.length);
  showCurrent();
}
function showCurrent() {
  if (!records.length) return;
  currentIndex %= records.length;
  $("#currentPhoto").src = urls[currentIndex];
  $("#photoName").textContent = records[currentIndex].name;
  $("#photoCount").textContent = (currentIndex + 1) + " من " + records.length + " · معاينة محلية";
  $("#index").textContent = (currentIndex + 1) + " / " + records.length;
}
export function nextPhoto() {
  if (!records.length) return;
  currentIndex = (currentIndex + 1) % records.length;
  showCurrent();
}
export function photoCount() { return records.length; }
export async function initializePhotos() {
  records = await getPhotos();
  releaseUrls();
  urls = records.map((record) => URL.createObjectURL(record.blob));
  draw();
  $("#files").addEventListener("change", async (event) => {
    const files = [...event.target.files].filter((file) => ["image/jpeg","image/png","image/webp"].includes(file.type));
    const room = Math.max(0, MAX_PHOTOS - records.length);
    for (const file of files.slice(0, room)) {
      const record = { id: crypto.randomUUID(), name: file.name, type: file.type, size: file.size, blob: file, createdAt: Date.now() };
      await putPhoto(record);
      records.push(record);
      urls.push(URL.createObjectURL(file));
    }
    draw();
    event.target.value = "";
  });
  $("#clearPhotos").addEventListener("click", async () => {
    await clearPhotos();
    releaseUrls();
    records = [];
    currentIndex = 0;
    draw();
  });
  window.addEventListener("beforeunload", releaseUrls);
}
