export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "https://professor-lido-api.YOUR_SUBDOMAIN.workers.dev").replace(/\/$/, "");
export type LidoUser = { id: string; email: string; display_name: string; role: string };
export function getToken() { if (typeof window === "undefined") return null; return localStorage.getItem("lido.token"); }
export function saveSession(token: string, user: LidoUser) { localStorage.setItem("lido.token", token); localStorage.setItem("lido.user", JSON.stringify(user)); }
export function clearSession() { localStorage.removeItem("lido.token"); localStorage.removeItem("lido.user"); }
export async function apiFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set("Content-Type", "application/json");
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(API_BASE + path, { ...init, headers });
  if (response.status === 401 && typeof window !== "undefined") { clearSession(); window.location.assign("/login"); }
  return response;
}
