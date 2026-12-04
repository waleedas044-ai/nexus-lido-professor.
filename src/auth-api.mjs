const COOKIE = "__Host-nexus_id";
const SESSION_DAYS = 30;
const PASSWORD_ITERATIONS = 310000;
const DEFAULT_LIMITS = { guestDailyLimit: 5, memberDailyLimit: 100 };

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY", ...headers }
});
const fail = (error, status = 400) => json({ error }, status);
const db = env => {
  if (!env.AUTH_DB) throw Object.assign(Error("قاعدة بيانات NEXUS ID غير مربوطة. راجع إعداد AUTH_DB."), { status: 503 });
  if (!env.AUTH_SECRET || String(env.AUTH_SECRET).length < 32) throw Object.assign(Error("سر AUTH_SECRET غير مضبوط في Cloudflare."), { status: 503 });
  return env.AUTH_DB;
};
const bytesToHex = bytes => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
const randomToken = (n = 32) => {
  const b = crypto.getRandomValues(new Uint8Array(n));
  let s = ""; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};
const sha256 = async value => bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
async function hmac(env, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(env.AUTH_SECRET)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
async function passwordHash(password, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/.{2}/g).map(x => parseInt(x, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, material, 256);
  return { salt: bytesToHex(salt), hash: bytesToHex(bits) };
}
function constantTime(a, b) {
  a = String(a || ""); b = String(b || "");
  let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
async function readBody(req, max = 5000) {
  const text = await req.text(); if (text.length > max) throw Object.assign(Error("البيانات أكبر من الحد المسموح."), { status: 413 });
  try { return JSON.parse(text || "{}"); } catch { throw Object.assign(Error("بيانات الطلب غير صالحة."), { status: 400 }); }
}
function originOk(req) {
  const origin = req.headers.get("Origin");
  return !origin || origin === new URL(req.url).origin;
}
function cookies(req) {
  return Object.fromEntries((req.headers.get("Cookie") || "").split(";").map(x => x.trim()).filter(Boolean).map(x => {
    const i = x.indexOf("="); return i < 0 ? [x, ""] : [x.slice(0, i), decodeURIComponent(x.slice(i + 1))];
  }));
}
function setSessionCookie(token) {
  return { "Set-Cookie": COOKIE + "=" + token + "; Path=/; Max-Age=" + (SESSION_DAYS * 86400) + "; HttpOnly; Secure; SameSite=Lax" };
}
function clearSessionCookie() {
  return { "Set-Cookie": COOKIE + "=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" };
}
function ipOf(req) { return req.headers.get("CF-Connecting-IP") || "unknown"; }
async function rateLimit(req, env, action) {
  const d = db(env), now = Date.now(), ipHash = await hmac(env, ipOf(req));
  const row = await d.prepare(`INSERT INTO auth_rate_limits(ip_hash, action, window_started_at, attempts)
    VALUES(?,?,?,1) ON CONFLICT(ip_hash,action) DO UPDATE SET
    attempts=CASE WHEN window_started_at < ? THEN 1 ELSE attempts+1 END,
    window_started_at=CASE WHEN window_started_at < ? THEN ? ELSE window_started_at END
    RETURNING attempts`).bind(ipHash, action, now, now - 900000, now - 900000, now).first();
  return Number(row?.attempts || 0) <= 10;
}
async function getUser(req, env) {
  const token = cookies(req)[COOKIE]; if (!token) return null;
  const tokenHash = await sha256(token), now = Date.now();
  const row = await db(env).prepare(`SELECT u.id,u.email,u.display_name,u.status,u.created_at,u.last_active_at
    FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>? LIMIT 1`).bind(tokenHash, now).first();
  if (!row || row.status !== "active") return null;
  return row;
}
async function createSession(req, env, userId) {
  const token = randomToken(32), tokenHash = await sha256(token), now = Date.now();
  await db(env).prepare("INSERT INTO auth_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)")
    .bind(tokenHash, userId, now, now + SESSION_DAYS * 86400000).run();
  return token;
}
async function limits(env) {
  const d = db(env);
  const rows = await d.prepare("SELECT key,value FROM auth_settings WHERE key IN ('guestDailyLimit','memberDailyLimit')").all();
  const result = { ...DEFAULT_LIMITS };
  for (const row of rows.results || []) {
    const n = Number(row.value); if (Number.isInteger(n) && n >= 0 && n <= 500) result[row.key] = n;
  }
  return result;
}
async function usageFor(req, env, user) {
  const day = new Date().toISOString().slice(0, 10);
  const actor = user ? "u:" + user.id : "g:" + await hmac(env, ipOf(req) + "|" + (req.headers.get("User-Agent") || "").slice(0, 180));
  const row = await db(env).prepare("SELECT count FROM auth_message_usage WHERE actor_key=? AND day=?").bind(actor, day).first();
  const lim = await limits(env);
  const limit = user ? lim.memberDailyLimit : lim.guestDailyLimit;
  return { day, used: Number(row?.count || 0), limit, remaining: Math.max(0, limit - Number(row?.count || 0)), member: !!user };
}
async function quota(req, env) {
  const user = await getUser(req, env), usage = await usageFor(req, env, user);
  if (usage.remaining <= 0) return { response: json({ error: usage.member
    ? "وصلت إلى حد الرسائل اليومي للحساب. جرّب غدًا."
    : "انتهت رسائلك المجانية لهذا اليوم. سجّل الدخول إلى NEXUS ID للحصول على حد استخدام أعلى.",
    code: "DAILY_LIMIT", usage }, 429) };
  const actor = user ? "u:" + user.id : "g:" + await hmac(env, ipOf(req) + "|" + (req.headers.get("User-Agent") || "").slice(0, 180));
  const d = db(env);
  const row = await d.prepare(`INSERT INTO auth_message_usage(actor_key,day,count) VALUES(?,?,1)
    ON CONFLICT(actor_key,day) DO UPDATE SET count=count+1 WHERE count < ? RETURNING count`)
    .bind(actor, usage.day, usage.limit).first();
  if (!row) return { response: json({ error: "انتهى حد الرسائل اليومي. جرّب لاحقًا أو سجّل الدخول.", code: "DAILY_LIMIT", usage: await usageFor(req, env, user) }, 429) };
  if (user) await d.prepare("UPDATE auth_users SET last_active_at=? WHERE id=?").bind(Date.now(), user.id).run();
  return { user, usage: { ...usage, used: Number(row.count), remaining: Math.max(0, usage.limit - Number(row.count)) } };
}

export async function enforceMessageQuota(req, env) {
  try {
    const result = await quota(req, env);
    return result.response || null;
  } catch (e) {
    return fail(e.message || "تعذر التحقق من حد الرسائل.", e.status || 503);
  }
}

export async function handleAuthApi(req, env) {
  const url = new URL(req.url), path = url.pathname;
  if (!path.startsWith("/api/auth/") && !path.startsWith("/api/admin/accounts")) return null;
  try {
    if (path.startsWith("/api/auth/") && !originOk(req)) return fail("مصدر الطلب غير مسموح.", 403);
    if (path === "/api/auth/me" && req.method === "GET") {
      const user = await getUser(req, env), usage = await usageFor(req, env, user);
      return json({ authenticated: !!user, user: user ? { id: user.id, email: user.email, displayName: user.display_name, createdAt: user.created_at } : null, usage });
    }
    if (path === "/api/auth/register" && req.method === "POST") {
      if (!(await rateLimit(req, env, "register"))) return fail("محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجددًا.", 429);
      const b = await readBody(req), email = String(b.email || "").trim().toLowerCase(), displayName = String(b.displayName || "").trim(), password = String(b.password || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return fail("اكتب بريدًا إلكترونيًا صحيحًا.");
      if (displayName.length < 2 || displayName.length > 50) return fail("الاسم يجب أن يكون بين حرفين و50 حرفًا.");
      if (password.length < 10 || password.length > 128) return fail("كلمة المرور يجب أن تكون من 10 إلى 128 حرفًا.");
      const d = db(env), id = crypto.randomUUID(), now = Date.now(), hp = await passwordHash(password);
      try {
        await d.prepare("INSERT INTO auth_users(id,email,display_name,password_hash,password_salt,status,created_at,last_active_at) VALUES(?,?,?,?,?,'active',?,?)")
          .bind(id, email, displayName, hp.hash, hp.salt, now, now).run();
      } catch { return fail("هذا البريد مسجّل بالفعل. جرّب تسجيل الدخول.", 409); }
      const token = await createSession(req, env, id);
      return json({ ok: true, user: { id, email, displayName } }, 201, setSessionCookie(token));
    }
    if (path === "/api/auth/login" && req.method === "POST") {
      if (!(await rateLimit(req, env, "login"))) return fail("محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجددًا.", 429);
      const b = await readBody(req), email = String(b.email || "").trim().toLowerCase(), password = String(b.password || "");
      const d = db(env), user = await d.prepare("SELECT id,email,display_name,password_hash,password_salt,status FROM auth_users WHERE email=? COLLATE NOCASE LIMIT 1").bind(email).first();
      let valid = false;
      if (user && user.status === "active" && password.length <= 128) {
        const hp = await passwordHash(password, user.password_salt); valid = constantTime(hp.hash, user.password_hash);
      } else {
        // Keep the failure path computationally similar for unknown addresses.
        await passwordHash(password.slice(0, 128) || "invalid-password");
      }
      if (!valid) return fail("البريد الإلكتروني أو كلمة المرور غير صحيحة.", 401);
      const now = Date.now();
      await d.prepare("UPDATE auth_users SET last_active_at=? WHERE id=?").bind(now, user.id).run();
      const token = await createSession(req, env, user.id);
      return json({ ok: true, user: { id: user.id, email: user.email, displayName: user.display_name } }, 200, setSessionCookie(token));
    }
    if (path === "/api/auth/logout" && req.method === "POST") {
      const token = cookies(req)[COOKIE];
      if (token) await db(env).prepare("DELETE FROM auth_sessions WHERE token_hash=?").bind(await sha256(token)).run();
      return json({ ok: true }, 200, clearSessionCookie());
    }
    if (path === "/api/admin/accounts" || path === "/api/admin/accounts/settings") {
      const auth = req.headers.get("Authorization") || "", expected = String(env.ADMIN_TOKEN || "");
      if (!expected || !constantTime(auth.replace(/^Bearer\s+/i, ""), expected)) return fail("غير مصرح.", 401);
      if (path.endsWith("/settings")) {
        if (req.method === "GET") return json({ limits: await limits(env) });
        if (req.method === "PUT") {
          const b = await readBody(req), guest = Number(b.guestDailyLimit), member = Number(b.memberDailyLimit);
          if (!Number.isInteger(guest) || guest < 0 || guest > 50 || !Number.isInteger(member) || member < 1 || member > 500) return fail("حد الزوار 0–50 وحد الأعضاء 1–500.");
          const d = db(env);
          await d.batch([
            d.prepare("INSERT INTO auth_settings(key,value) VALUES('guestDailyLimit',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(guest)),
            d.prepare("INSERT INTO auth_settings(key,value) VALUES('memberDailyLimit',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(member))
          ]);
          return json({ limits: { guestDailyLimit: guest, memberDailyLimit: member } });
        }
      }
      if (path === "/api/admin/accounts" && req.method === "GET") {
        const d = db(env), day = new Date().toISOString().slice(0, 10);
        const rows = await d.prepare(`SELECT u.id,u.email,u.display_name,u.status,u.created_at,u.last_active_at,
          COALESCE((SELECT count FROM auth_message_usage m WHERE m.actor_key='u:'||u.id AND m.day=?),0) AS today_messages
          FROM auth_users u ORDER BY u.created_at DESC LIMIT 300`).bind(day).all();
        const count = await d.prepare("SELECT COUNT(*) AS total FROM auth_users").first();
        return json({ items: rows.results || [], total: Number(count?.total || 0) });
      }
      if (path === "/api/admin/accounts" && req.method === "PATCH") {
        const b = await readBody(req), status = b.status === "disabled" ? "disabled" : b.status === "active" ? "active" : "";
        if (!b.id || !status) return fail("بيانات الحساب غير صالحة.");
        const result = await db(env).prepare("UPDATE auth_users SET status=? WHERE id=?").bind(status, String(b.id)).run();
        if (!result.meta?.changes) return fail("الحساب غير موجود.", 404);
        if (status === "disabled") await db(env).prepare("DELETE FROM auth_sessions WHERE user_id=?").bind(String(b.id)).run();
        return json({ ok: true });
      }
    }
    return fail("المسار غير موجود.", 404);
  } catch (e) {
    return fail(e.message || "حدث خطأ بالخادم.", e.status || 500);
  }
}
