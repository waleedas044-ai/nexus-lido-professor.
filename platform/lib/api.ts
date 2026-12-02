export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "https://professor-lido-api.waleedas044.workers.dev").replace(/\/$/, "");

export type LidoUser = {
  id: string;
  email: string;
  display_name: string;
  role: string;
};

// This is only a UI hint. The HttpOnly cookie and API validate every real request.
export function hasSession() {
  if (typeof window === "undefined") return false;
  return Boolean(localStorage.getItem("lido.user"));
}

export function saveSession(user: LidoUser) {
  localStorage.removeItem("lido.token");
  localStorage.setItem("lido.user", JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem("lido.token");
  localStorage.removeItem("lido.user");
}

export async function apiFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  if (init.body && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(API_BASE + path, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store"
  });

  if (response.status === 401 && typeof window !== "undefined") {
    clearSession();
    if (!window.location.pathname.startsWith("/login")) {
      window.location.assign("/login");
    }
  }
  return response;
}
