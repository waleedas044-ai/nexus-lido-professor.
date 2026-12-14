export function parsePageRange(input, pageCount) {
  if (!Number.isInteger(pageCount) || pageCount < 1) throw new Error("عدد صفحات الملف غير صالح.");
  const raw = String(input ?? "").trim();
  if (!raw) throw new Error("اكتب نطاق الصفحات أولاً، مثل 1-5,8.");
  const selected = new Set();
  for (const token of raw.split(",")) {
    const part = token.trim();
    if (!part) throw new Error("يوجد جزء فارغ في نطاق الصفحات.");
    const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error("صيغة النطاق غير صحيحة. استخدم مثالاً مثل 1-5,8,10-12.");
    const start = Number(match[1]), end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < start || end > pageCount) throw new Error("النطاق " + part + " خارج صفحات الملف (1-" + pageCount + ").");
    for (let page = start; page <= end; page += 1) selected.add(page - 1);
  }
  return [...selected].sort((a, b) => a - b);
}
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return bytes + " بايت";
  const units = ["KB", "MB", "GB", "TB"]; let value = bytes / 1024, unit = units[0];
  for (let i = 1; value >= 1024 && i < units.length - 1; i += 1) { value /= 1024; unit = units[i]; }
  return value.toFixed(value >= 100 ? 0 : 1) + " " + unit;
}

export function getRemainingPageIndexes(input, pageCount) {
  const removed = new Set(parsePageRange(input, pageCount));
  const remaining = [];
  for (let index = 0; index < pageCount; index += 1) {
    if (!removed.has(index)) remaining.push(index);
  }
  if (!remaining.length) throw new Error("لا يمكن حذف كل صفحات الملف. اترك صفحة واحدة على الأقل.");
  return remaining;
}
