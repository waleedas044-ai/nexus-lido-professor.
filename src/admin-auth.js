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
