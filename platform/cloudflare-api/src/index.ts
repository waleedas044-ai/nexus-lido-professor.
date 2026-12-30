import { handleSmm } from "./smm";
interface Env {
  DB: D1Database;
  GEMINI_API_KEY: string;
  GEMINI_MODEL?: string;
  JWT_SECRET: string;
  WEB_ORIGIN: string;
  WHATSAPP_BACKEND_URL?: string;
  WHATSAPP_BACKEND_TOKEN?: string;
  WHATSAPP_IDENTITY_SECRET?: string;
}

type UserRow = {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: string;
  is_active: number;
};
type RateRow = { request_count: number };

const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_COOKIE = "lido_session";
const DUMMY_PASSWORD_HASH =
  "pbkdf2_sha256$310000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const enc = new TextEncoder();
const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
const fail = (message: string, status: number, headers: HeadersInit = {}) =>
  json({ error: message }, status, headers);
const randomId = () => crypto.randomUUID();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const fromB64url = (value: string) =>
  Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4)), c => c.charCodeAt(0));

function allowedOrigins(env: Env) {
  return (env.WEB_ORIGIN || "").split(",").map(value => value.trim()).filter(Boolean);
}
function originAllowed(request: Request, env: Env) {
  const origin = request.headers.get("origin");
  if (!origin) return request.method === "GET" || request.method === "HEAD";
  return allowedOrigins(env).includes(origin);
}
function cors(request: Request, env: Env): Headers {
  const headers = new Headers({
    "access-control-allow-methods": "GET,POST,PUT,PATCH,OPTIONS,DELETE",
    "access-control-allow-headers": "Content-Type,Authorization,X-File-Name",
    "access-control-max-age": "600",
    "access-control-allow-credentials": "true",
    "vary": "Origin"
  });
  const origin = request.headers.get("origin");
  if (origin && allowedOrigins(env).includes(origin)) headers.set("access-control-allow-origin", origin);
  return headers;
}
function sessionCookie(token: string, maxAge = SESSION_SECONDS) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${maxAge}`;
}
function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0`;
}
function readCookie(request: Request, name: string) {
  const raw = request.headers.get("cookie") || "";
  for (const item of raw.split(";")) {
    const index = item.indexOf("=");
    if (index < 0) continue;
    if (item.slice(0, index).trim() === name) return item.slice(index + 1).trim();
  }
  return null;
}
async function readJson<T>(request: Request, maxBytes: number): Promise<T | null> {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("application/json")) return null;
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) return null;
  const raw = await request.text();
  if (enc.encode(raw).byteLength > maxBytes) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}
async function hashText(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return b64url(new Uint8Array(digest)).slice(0, 32);
}
async function clientKey(request: Request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return hashText(ip);
}
async function rateLimit(env: Env, key: string, limit: number, windowSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(now).run();
  const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
  const expiresAt = windowStart + windowSeconds;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket_key, window_start, request_count, expires_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(bucket_key) DO UPDATE SET
       window_start = excluded.window_start,
       request_count = CASE
         WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.request_count + 1
         ELSE 1
       END,
       expires_at = excluded.expires_at
     RETURNING request_count`
  ).bind(key, windowStart, expiresAt).first<RateRow>();
  if (!row) throw new Error("Rate limit storage did not return a counter.");
  return {
    allowed: row.request_count <= limit,
    retryAfter: Math.max(1, expiresAt - now)
  };
}
async function passwordHash(password: string, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 },
    material,
    256
  );
  return `pbkdf2_sha256$310000$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}
async function verifyPassword(password: string, stored: string) {
  const [scheme, rounds, saltText] = stored.split("$");
  if (scheme !== "pbkdf2_sha256" || Number(rounds) !== 310000 || !saltText) return false;
  const candidate = await passwordHash(password, fromB64url(saltText));
  const a = enc.encode(candidate);
  const b = enc.encode(stored);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}
async function sign(payload: Record<string, unknown>, secret: string) {
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${body}`)));
  return `${header}.${body}.${b64url(signature)}`;
}
async function issueSession(env: Env, userId: string, userAgent: string) {
  const id = randomId();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_SECONDS;
  await env.DB.prepare(
    "INSERT INTO sessions (id,user_id,created_at,last_seen_at,expires_at,user_agent) VALUES (?,?,?,?,?,?)"
  ).bind(id, userId, now, now, expiresAt, userAgent.slice(0, 200)).run();
  return sign({ sub: userId, sid: id, iat: now, exp: expiresAt }, env.JWT_SECRET);
}
function sessionIdFromRequest(request: Request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  try {
    const body = token.split(".")[1];
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return typeof claims.sid === "string" ? claims.sid : null;
  } catch { return null; }
}
async function currentUser(request: Request, env: Env): Promise<UserRow | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || !env.JWT_SECRET || env.JWT_SECRET.length < 32) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerText, bodyText, signatureText] = parts;
    const header = JSON.parse(new TextDecoder().decode(fromB64url(headerText)));
    if (header.alg !== "HS256" || header.typ !== "JWT") return null;
    const key = await crypto.subtle.importKey(
      "raw", enc.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "HMAC", key, fromB64url(signatureText), enc.encode(`${headerText}.${bodyText}`)
    );
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(bodyText)));
    const now = Math.floor(Date.now() / 1000);
    if (!valid || typeof claims.sub !== "string" || typeof claims.sid !== "string" ||
        typeof claims.exp !== "number" || typeof claims.iat !== "number" ||
        claims.exp <= now || claims.iat > now + 60 || claims.exp - claims.iat > SESSION_SECONDS) return null;
    const session = await env.DB.prepare(
      "SELECT id,last_seen_at FROM sessions WHERE id=? AND user_id=? AND expires_at>?"
    ).bind(claims.sid, claims.sub, now).first<{ id: string; last_seen_at: number }>();
    if (!session) return null;
    if (now - session.last_seen_at >= 900) {
      await env.DB.prepare("UPDATE sessions SET last_seen_at=? WHERE id=?").bind(now, claims.sid).run();
    }
    return await env.DB.prepare(
      "SELECT id,email,display_name,password_hash,role,is_active FROM users WHERE id=? AND is_active=1"
    ).bind(claims.sub).first<UserRow>();
  } catch {
    return null;
  }
}
async function requireUser(request: Request, env: Env) {
  const user = await currentUser(request, env);
  return user ? { user } : { response: fail("سجّل الدخول أولاً.", 401) };
}

function whatsappBackendBase(env: Env) {
  const fallback = "https://nexus-lido.freesrv.com";
  const raw = String(env.WHATSAPP_BACKEND_URL || fallback).trim().replace(/^["']|["']$/g, "");
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "nexus-lido.freesrv.com" ||
        parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.port && parsed.port !== "443")) {
      throw new Error("Untrusted WhatsApp backend origin");
    }
    return parsed;
  } catch {
    return new URL(fallback);
  }
}

function retryResponse(seconds: number) {
  return fail("تم تجاوز عدد الطلبات المسموح به. انتظر قليلًا ثم حاول مجددًا.", 429, {
    "retry-after": String(seconds)
  });
}
function isAdmin(user: UserRow) {
  return user.role === "admin";
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    if (!originAllowed(request, env)) return fail("Origin غير مسموح به.", 403);
    return new Response(null, { status: 204, headers: cors(request, env) });
  }
  if (!originAllowed(request, env)) return fail("هذا المصدر غير مسموح له بالوصول إلى API.", 403);
  if (path === "/health" && method === "GET") {
    return json({ status: "ok", service: "professor-lido-cloudflare-api" });
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    return fail("إعداد JWT_SECRET غير مكتمل على الخادم.", 503);
  }

  const ipKey = await clientKey(request);

  if (path === "/api/auth/register" && method === "POST") {
    const limit = await rateLimit(env, `register:ip:${ipKey}`, 3, 3600);
    if (!limit.allowed) return retryResponse(limit.retryAfter);
    const body = await readJson<{ email?: string; password?: string; display_name?: string }>(request, 4096);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const suppliedName = typeof body?.display_name === "string" ? body.display_name.trim() : "";
    const emailName = (email.split("@")[0] || "NEXUS").replace(/[^\p{L}\p{N}._-]/gu, " ").trim();
    const displayName = suppliedName || (emailName.length >= 2 ? emailName.slice(0, 80) : "NEXUS User");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        password.length < 12 || password.length > 128 || displayName.length > 80) {
      return fail("أدخل بريدًا صحيحًا وكلمة مرور من 12 إلى 128 حرفًا.", 400);
    }
    const id = randomId();
    const hashed = await passwordHash(password);
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO users (id,email,display_name,password_hash,role,is_active,created_at) VALUES (?,?,?,?, 'user',1,?)"
    ).bind(id, email, displayName, hashed, new Date().toISOString()).run();
    if (!result.meta.changes) return fail("تعذر إنشاء الحساب بهذه البيانات. جرّب تسجيل الدخول أو استخدم بريدًا آخر.", 409);
    const token = await issueSession(env, id, request.headers.get("user-agent") || "");
    return json(
      { user: { id, email, display_name: displayName, role: "user" } },
      201,
      { "set-cookie": sessionCookie(token) }
    );
  }

  if (path === "/api/auth/login" && method === "POST") {
    const limit = await rateLimit(env, `login:ip:${ipKey}`, 5, 900);
    if (!limit.allowed) return retryResponse(limit.retryAfter);
    const body = await readJson<{ email?: string; password?: string }>(request, 4096);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!email || email.length > 254 || password.length > 128) {
      return fail("البريد الإلكتروني أو كلمة المرور غير صحيحة.", 401);
    }
    const user = await env.DB.prepare(
      "SELECT id,email,display_name,password_hash,role,is_active FROM users WHERE email=?"
    ).bind(email).first<UserRow>();
    const passwordOk = await verifyPassword(password, user?.password_hash || DUMMY_PASSWORD_HASH);
    if (!user || !user.is_active || !passwordOk) {
      return fail("البريد الإلكتروني أو كلمة المرور غير صحيحة.", 401);
    }
    await env.DB.prepare("DELETE FROM rate_limits WHERE bucket_key=?").bind(`login:ip:${ipKey}`).run();
    const token = await issueSession(env, user.id, request.headers.get("user-agent") || "");
    return json(
      { user: { id: user.id, email: user.email, display_name: user.display_name, role: user.role } },
      200,
      { "set-cookie": sessionCookie(token) }
    );
  }

  if (path === "/api/auth/logout" && method === "POST") {
    // Revoke only a cryptographically verified session; never trust an unsigned cookie payload.
    const verifiedUser = await currentUser(request, env);
    const sid = verifiedUser ? sessionIdFromRequest(request) : null;
    if (sid && verifiedUser) {
      await env.DB.prepare("DELETE FROM sessions WHERE id=? AND user_id=?")
        .bind(sid, verifiedUser.id).run();
    }
    return json({ success: true }, 200, { "set-cookie": clearSessionCookie() });
  }

  if (path === "/api/auth/me" && method === "GET") {
    const auth = await requireUser(request, env);
    if ("response" in auth) return auth.response;
    return json({
      user: {
        id: auth.user.id,
        email: auth.user.email,
        display_name: auth.user.display_name,
        role: auth.user.role
      }
    });
  }

  const auth = await requireUser(request, env);
  if ("response" in auth) return auth.response;
  const user = auth.user;

  const smmResponse = await handleSmm(request, env, user);
  if (smmResponse) return smmResponse;

  if (path.startsWith("/api/whatsapp/")) {
    // The cron-only tick endpoint must never be exposed through a user session proxy.
    if (path === "/api/whatsapp/schedule/tick") return fail("المسار مخصص لمهمة الجدولة الداخلية.", 404);
    if (!["GET", "HEAD", "POST", "PUT", "DELETE"].includes(method)) {
      return fail("طريقة الطلب غير مسموح بها.", 405);
    }
    if (!env.WHATSAPP_BACKEND_TOKEN || !env.WHATSAPP_IDENTITY_SECRET || env.WHATSAPP_IDENTITY_SECRET.length < 32) {
      return fail("خدمة واتساب متعددة المستخدمين غير مكتملة الإعداد.", 503);
    }
    const sessionId = sessionIdFromRequest(request);
    if (!sessionId) return fail("جلسة الحساب غير صالحة.", 401);
    const now = Math.floor(Date.now() / 1000);
    const identity = await sign({
      sub: user.id,
      sid: sessionId,
      aud: "nexus-whatsapp",
      scope: "whatsapp",
      iat: now,
      exp: now + 45
    }, env.WHATSAPP_IDENTITY_SECRET);
    const backendUrl = new URL(path.replace(/^\/api\/whatsapp/, "") || "/", whatsappBackendBase(env));
    backendUrl.search = url.search;
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    headers.delete("host");
    headers.delete("origin");
    headers.set("authorization", "Bearer " + env.WHATSAPP_BACKEND_TOKEN);
    headers.set("x-nexus-identity", identity);
    headers.set("cache-control", "no-store");
    const init: RequestInit = { method, headers, redirect: "manual" };
    if (method !== "GET" && method !== "HEAD") init.body = request.body;
    try {
      return await fetch(new Request(backendUrl, init));
    } catch {
      return fail("تعذّر الاتصال بخدمة واتساب.", 502);
    }
  }

  if (path === "/api/auth/sessions" && method === "GET") {
    const now = Math.floor(Date.now() / 1000);
    const currentSid = sessionIdFromRequest(request);
    const { results } = await env.DB.prepare(
      "SELECT id,created_at,last_seen_at,expires_at,user_agent FROM sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC LIMIT 20"
    ).bind(user.id, now).all<{ id: string; created_at: number; last_seen_at: number; expires_at: number; user_agent: string }>();
    return json({ sessions: results.map((item) => ({
      id: item.id, created_at: item.created_at, last_seen_at: item.last_seen_at,
      expires_at: item.expires_at, user_agent: item.user_agent, current: item.id === currentSid
    })) });
  }

  if (path === "/api/auth/sessions/revoke" && method === "POST") {
    const body = await readJson<{ session_id?: string }>(request, 2048);
    const sessionId = typeof body?.session_id === "string" ? body.session_id : "";
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return fail("معرّف الجلسة غير صالح.", 400);
    await env.DB.prepare("DELETE FROM sessions WHERE id=? AND user_id=?").bind(sessionId, user.id).run();
    const headers = sessionId === sessionIdFromRequest(request) ? { "set-cookie": clearSessionCookie() } : {};
    return json({ success: true }, 200, headers);
  }

  if (path === "/api/auth/logout-all" && method === "POST") {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(user.id).run();
    return json({ success: true }, 200, { "set-cookie": clearSessionCookie() });
  }

  if (path.startsWith("/api/admin/")) {
    if (!isAdmin(user)) return fail("هذه العملية تتطلب صلاحية مسؤول.", 403);
    if (path === "/api/admin/users" && method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id,email,display_name,role,is_active,created_at FROM users ORDER BY created_at DESC LIMIT 100"
      ).all();
      return json(results);
    }
    return fail("مسار الإدارة غير موجود.", 404);
  }

  if (path === "/api/conversations" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id,title,created_at FROM conversations WHERE owner_id=? ORDER BY created_at DESC LIMIT 100"
    ).bind(user.id).all();
    return json(results);
  }

  const conversationMatch = path.match(/^\/api\/conversations\/([0-9a-f-]+)$/i);
  if (conversationMatch && method === "GET") {
    const id = conversationMatch[1];
    const conversation = await env.DB.prepare(
      "SELECT id,title,created_at FROM conversations WHERE id=? AND owner_id=?"
    ).bind(id, user.id).first();
    if (!conversation) return fail("المحادثة غير موجودة.", 404);
    const { results } = await env.DB.prepare(
      "SELECT id,role,content,created_at FROM messages WHERE conversation_id=? ORDER BY created_at ASC LIMIT 500"
    ).bind(id).all();
    return json({ ...conversation, messages: results });
  }

  if (path === "/api/chat" && method === "POST") {
    const accountLimit = await rateLimit(env, `chat:user:${user.id}`, 30, 3600);
    const networkLimit = await rateLimit(env, `chat:ip:${ipKey}`, 60, 3600);
    if (!accountLimit.allowed) return retryResponse(accountLimit.retryAfter);
    if (!networkLimit.allowed) return retryResponse(networkLimit.retryAfter);
    const body = await readJson<{ message?: string; conversation_id?: string | null }>(request, 50_000);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > 12000) {
      return fail("الرسالة مطلوبة وبحد أقصى 12000 حرف.", 400);
    }
    if (!env.GEMINI_API_KEY) return fail("مفتاح مزود الذكاء الاصطناعي غير مضبوط على الخادم.", 503);

    if (body?.conversation_id !== undefined && body.conversation_id !== null &&
        (typeof body.conversation_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.conversation_id))) {
      return fail("معرّف المحادثة غير صالح.", 400);
    }
    const conversationId = typeof body?.conversation_id === "string" ? body.conversation_id : randomId();
    if (typeof body?.conversation_id === "string") {
      const found = await env.DB.prepare(
        "SELECT id FROM conversations WHERE id=? AND owner_id=?"
      ).bind(conversationId, user.id).first();
      if (!found) return fail("المحادثة غير موجودة.", 404);
    } else {
      await env.DB.prepare(
        "INSERT INTO conversations (id,owner_id,title,created_at) VALUES (?,?,?,?)"
      ).bind(conversationId, user.id, message.slice(0, 70), new Date().toISOString()).run();
    }

    const history = await env.DB.prepare(
      "SELECT role,content FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 20"
    ).bind(conversationId).all<{ role: string; content: string }>();
    let contextBudget = Math.max(0, 30_000 - message.length);
    const selectedHistory: Array<{ role: string; content: string }> = [];
    for (const item of history.results) {
      if (contextBudget <= 0) break;
      const content = item.content.slice(-contextBudget);
      selectedHistory.unshift({ role: item.role, content });
      contextBudget -= content.length;
    }
    const contents = [
      ...selectedHistory,
      { role: "user", content: message }
    ].map(item => ({
      role: item.role === "assistant" ? "model" : "user",
      parts: [{ text: item.content }]
    }));

    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    let providerResponse: Response;
    try {
      providerResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({
            system_instruction: {
              parts: [{
                text: "أنت المساعد الذكي في منصة NEXUS LIDO PROFESSOR. تحدث بالعربية المصرية بوضوح ما لم يطلب المستخدم لغة أخرى. كن دقيقاً، وصرّح بحدود معرفتك، ولا تدّع تنفيذ شيء لم تنفذه."
              }]
            },
            contents,
            generationConfig: { temperature: 0.7, maxOutputTokens: 1800 }
          }),
          signal: AbortSignal.timeout(55_000)
        }
      );
    } catch {
      return fail("تعذر الاتصال بمزود الذكاء الاصطناعي أو انتهت مهلة الطلب.", 502);
    }
    if (!providerResponse.ok) {
      console.error("Gemini provider returned status", providerResponse.status);
      return fail("تعذر الحصول على رد من مزود الذكاء الاصطناعي. حاول لاحقًا.", 502);
    }
    const data = await providerResponse.json<any>();
    const answer = (data.candidates?.[0]?.content?.parts || [])
      .map((part: any) => typeof part.text === "string" ? part.text : "")
      .join("").trim();
    if (!answer) return fail("عاد مزود الذكاء الاصطناعي برد فارغ.", 502);

    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO messages (id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?)"
      ).bind(randomId(), conversationId, "user", message, new Date(now).toISOString()),
      env.DB.prepare(
        "INSERT INTO messages (id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?)"
      ).bind(randomId(), conversationId, "assistant", answer, new Date(now + 1).toISOString())
    ]);
    return json({ conversation_id: conversationId, reply: answer });
  }

  if (path === "/api/projects" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id,name,description,created_at FROM projects WHERE owner_id=? ORDER BY created_at DESC LIMIT 100"
    ).bind(user.id).all();
    return json(results);
  }

  if (path === "/api/projects" && method === "POST") {
    const writeLimit = await rateLimit(env, `write:user:${user.id}`, 60, 3600);
    if (!writeLimit.allowed) return retryResponse(writeLimit.retryAfter);
    const body = await readJson<{ name?: string; description?: string }>(request, 20_000);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const description = typeof body?.description === "string" ? body.description.trim() : "";
    if (!name || name.length > 160 || description.length > 4000) {
      return fail("اسم المشروع مطلوب، والوصف يجب ألا يتجاوز 4000 حرف.", 400);
    }
    const id = randomId();
    const createdAt = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO projects (id,owner_id,name,description,created_at) VALUES (?,?,?,?,?)"
    ).bind(id, user.id, name, description, createdAt).run();
    return json({ id, name, description, created_at: createdAt }, 201);
  }

  if (conversationMatch && method === "DELETE") {
    const writeLimit = await rateLimit(env, `write:user:${user.id}`, 60, 3600);
    if (!writeLimit.allowed) return retryResponse(writeLimit.retryAfter);
    const result = await env.DB.prepare(
      "DELETE FROM conversations WHERE id=? AND owner_id=?"
    ).bind(conversationMatch[1], user.id).run();
    if (!result.meta.changes) return fail("المحادثة غير موجودة.", 404);
    return json({ success: true });
  }

  const projectMatch = path.match(/^\/api\/projects\/([0-9a-f-]+)$/i);
  if (projectMatch && method === "PATCH") {
    const writeLimit = await rateLimit(env, `write:user:${user.id}`, 60, 3600);
    if (!writeLimit.allowed) return retryResponse(writeLimit.retryAfter);
    const body = await readJson<{ name?: string; description?: string }>(request, 20_000);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const description = typeof body?.description === "string" ? body.description.trim() : "";
    if (!name || name.length > 160 || description.length > 4000) {
      return fail("اسم المشروع مطلوب، والوصف يجب ألا يتجاوز 4000 حرف.", 400);
    }
    const result = await env.DB.prepare(
      "UPDATE projects SET name=?,description=? WHERE id=? AND owner_id=?"
    ).bind(name, description, projectMatch[1], user.id).run();
    if (!result.meta.changes) return fail("المشروع غير موجود.", 404);
    return json({ success: true, id: projectMatch[1], name, description });
  }
  if (projectMatch && method === "DELETE") {
    const writeLimit = await rateLimit(env, `write:user:${user.id}`, 60, 3600);
    if (!writeLimit.allowed) return retryResponse(writeLimit.retryAfter);
    const result = await env.DB.prepare(
      "DELETE FROM projects WHERE id=? AND owner_id=?"
    ).bind(projectMatch[1], user.id).run();
    if (!result.meta.changes) return fail("المشروع غير موجود.", 404);
    return json({ success: true });
  }

  if (path === "/api/memory" && method === "GET") {
    const query = (url.searchParams.get("q") || "").trim().slice(0, 120);
    const projectId = (url.searchParams.get("project_id") || "").trim();
    const safeQuery = query.replace(/[%_]/g, "");
    const pattern = safeQuery ? `%${safeQuery}%` : "%";
    let memoryQuery = "SELECT id,project_id,title,SUBSTR(content,1,500) AS excerpt,source_type,tags_json,created_at,updated_at FROM memory_items WHERE owner_id=? AND (title LIKE ? OR content LIKE ? OR tags_json LIKE ?)";
    const bindings: unknown[] = [user.id, pattern, pattern, pattern];
    if (projectId) {
      memoryQuery += " AND project_id=?";
      bindings.push(projectId);
    }
    memoryQuery += " ORDER BY updated_at DESC LIMIT 50";
    const stored = await env.DB.prepare(memoryQuery).bind(...bindings).all<any>();
    let conversations: any[] = [];
    if (query.length >= 2) {
      const match = `%${query}%`;
      const found = await env.DB.prepare(
        "SELECT c.id,c.title,c.created_at,MAX(m.created_at) AS updated_at,SUBSTR(m.content,1,360) AS excerpt FROM conversations c JOIN messages m ON m.conversation_id=c.id WHERE c.owner_id=? AND (c.title LIKE ? OR m.content LIKE ?) GROUP BY c.id ORDER BY updated_at DESC LIMIT 25"
      ).bind(user.id, match, match).all<any>();
      conversations = found.results.map((item: any) => ({ ...item, kind: "conversation" }));
    }
    const projectPattern = query ? `%${query}%` : "%";
    const projectRows = await env.DB.prepare(
      "SELECT id,name,description,created_at FROM projects WHERE owner_id=? AND (name LIKE ? OR description LIKE ?) ORDER BY created_at DESC LIMIT 20"
    ).bind(user.id, projectPattern, projectPattern).all<any>();
    return json({
      items: stored.results.map((item: any) => ({ ...item, kind: "memory", tags: JSON.parse(item.tags_json || "[]") })),
      conversations,
      projects: projectRows.results.map((item: any) => ({ ...item, title: item.name, excerpt: item.description, kind: "project" }))
    });
  }

  if (path === "/api/memory" && method === "POST") {
    const writeLimit = await rateLimit(env, `memory:user:${user.id}`, 80, 3600);
    if (!writeLimit.allowed) return retryResponse(writeLimit.retryAfter);
    const body = await readJson<{ title?: string; content?: string; project_id?: string | null; source_type?: string; tags?: string[] }>(request, 60_000);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    const projectId = typeof body?.project_id === "string" ? body.project_id : null;
    const sourceType = ["note", "file", "project", "conversation"].includes(String(body?.source_type)) ? String(body?.source_type) : "note";
    const tags = Array.isArray(body?.tags) ? body.tags.filter((tag): tag is string => typeof tag === "string").map(tag => tag.trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [];
    if (!title || title.length > 180 || !content || content.length > 40000) {
      return fail("العنوان مطلوب، والمحتوى يجب ألا يتجاوز 40000 حرف.", 400);
    }
    if (projectId) {
      const project = await env.DB.prepare("SELECT id FROM projects WHERE id=? AND owner_id=?").bind(projectId, user.id).first();
      if (!project) return fail("المشروع المحدد غير موجود في حسابك.", 404);
    }
    const id = randomId();
    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO memory_items (id,owner_id,project_id,title,content,source_type,tags_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind(id, user.id, projectId, title, content, sourceType, JSON.stringify(tags), now, now).run();
    return json({ id, project_id: projectId, title, content, source_type: sourceType, tags, created_at: now, updated_at: now }, 201);
  }

  const memoryMatch = path.match(/^\/api\/memory\/([0-9a-f-]+)$/i);
  if (memoryMatch && method === "GET") {
    const item = await env.DB.prepare(
      "SELECT id,project_id,title,content,source_type,tags_json,created_at,updated_at FROM memory_items WHERE id=? AND owner_id=?"
    ).bind(memoryMatch[1], user.id).first<any>();
    if (!item) return fail("عنصر الذاكرة غير موجود.", 404);
    return json({ ...item, tags: JSON.parse(item.tags_json || "[]") });
  }
  if (memoryMatch && method === "DELETE") {
    const writeLimit = await rateLimit(env, `memory:user:${user.id}`, 80, 3600);
    if (!writeLimit.allowed) return retryResponse(writeLimit.retryAfter);
    const deleted = await env.DB.prepare("DELETE FROM memory_items WHERE id=? AND owner_id=?").bind(memoryMatch[1], user.id).run();
    if (!deleted.meta.changes) return fail("عنصر الذاكرة غير موجود.", 404);
    return json({ success: true });
  }

  return fail("المسار غير موجود.", 404);
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      const response = await handle(request, env);
      const headers = new Headers(response.headers);
      const corsHeaders = cors(request, env);
      corsHeaders.forEach((value, key) => headers.set(key, value));
      headers.set("x-content-type-options", "nosniff");
      headers.set("referrer-policy", "no-referrer");
      headers.set("x-frame-options", "DENY");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
      });
    } catch (error) {
      console.error("Professor Lido API error", error);
      return fail("حدث خطأ داخلي. راجع سجلات Cloudflare Worker.", 500);
    }
  }
};
