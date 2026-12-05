const MAX_LOGIN_ATTEMPTS = 8;
const LOGIN_WINDOW_SECONDS = 10 * 60;

async function loginKey(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return "security:admin-login:" + fingerprint.slice(0, 32);
}

export async function getLoginAttemptState(request, kv) {
  const key = await loginKey(request);
  const attempts = Math.max(0, Number(await kv.get(key)) || 0);
  return { key, attempts, blocked: attempts >= MAX_LOGIN_ATTEMPTS };
}

export async function recordLoginFailure(kv, key, attempts) {
  await kv.put(key, String(Math.min(MAX_LOGIN_ATTEMPTS, attempts + 1)), {
    expirationTtl: LOGIN_WINDOW_SECONDS
  });
}

export async function clearLoginFailures(kv, key) {
  await kv.delete(key);
}

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const SESSION_COOKIE = "lido_admin_session";

async function digestHex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function sessionTokenFromRequest(request) {
  const cookies = request.headers.get("Cookie") || "";
  for (const part of cookies.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) {
      const token = rest.join("=");
      return /^[a-f0-9]{64}$/.test(token) ? token : "";
    }
  }
  return "";
}

export async function createAdminSession(kv) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const key = "admin:session:" + await digestHex(token);
  await kv.put(key, "1", { expirationTtl: SESSION_TTL_SECONDS });
  return token;
}

export async function isAdminSession(request, kv) {
  const token = sessionTokenFromRequest(request);
  if (!token) return false;
  const key = "admin:session:" + await digestHex(token);
  return (await kv.get(key)) === "1";
}

export async function revokeAdminSession(request, kv) {
  const token = sessionTokenFromRequest(request);
  if (!token) return;
  const key = "admin:session:" + await digestHex(token);
  await kv.delete(key);
}

export function adminSessionCookie(token) {
  return SESSION_COOKIE + "=" + token + "; Path=/; Max-Age=" + SESSION_TTL_SECONDS + "; Secure; HttpOnly; SameSite=Strict";
}

export function clearAdminSessionCookie() {
  return SESSION_COOKIE + "=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict";
}
