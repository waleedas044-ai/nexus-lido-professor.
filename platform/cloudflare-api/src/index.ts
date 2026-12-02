interface Env {
  DB: D1Database;
  GEMINI_API_KEY: string;
  GEMINI_MODEL?: string;
  JWT_SECRET: string;
  WEB_ORIGIN: string;
}
type UserRow = { id: string; email: string; display_name: string; password_hash: string; role: string; is_active: number };
const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
const fail = (message: string, status: number) => json({ error: message }, status);
const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const fromB64url = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4)), c => c.charCodeAt(0));
const randomId = () => crypto.randomUUID();
async function passwordHash(password: string, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 }, material, 256);
  return `pbkdf2_sha256$310000$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
}
async function verifyPassword(password: string, stored: string) {
  const [scheme, rounds, saltText, hashText] = stored.split("$");
  if (scheme !== "pbkdf2_sha256" || Number(rounds) !== 310000 || !saltText || !hashText) return false;
  const candidate = await passwordHash(password, fromB64url(saltText));
  return candidate === stored;
}
async function sign(payload: Record<string, unknown>, secret: string) {
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${body}`)));
  return `${header}.${body}.${b64url(signature)}`;
}
async function currentUser(request: Request, env: Env): Promise<UserRow | null> {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !env.JWT_SECRET || env.JWT_SECRET.length < 32) return null;
  try {
    const [header, body, signature] = token.split(".");
    const key = await crypto.subtle.importKey("raw", enc.encode(env.JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, fromB64url(signature), enc.encode(`${header}.${body}`));
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!valid || claims.exp < Math.floor(Date.now() / 1000) || !claims.sub) return null;
    return await env.DB.prepare("SELECT id,email,display_name,password_hash,role,is_active FROM users WHERE id=? AND is_active=1").bind(claims.sub).first<UserRow>();
  } catch { return null; }
}
async function requireUser(request: Request, env: Env) {
  const user = await currentUser(request, env);
  return user ? { user } : { response: fail("سجّل الدخول أولاً.", 401) };
}
function cors(request: Request, env: Env) {
  const origin = request.headers.get("origin") || "";
  const allowed = env.WEB_ORIGIN.split(",").map(x => x.trim()).filter(Boolean);
  const headers: Record<string, string> = { "access-control-allow-methods": "GET,POST,PATCH,OPTIONS,DELETE", "access-control-allow-headers": "Content-Type,Authorization", "vary": "Origin" };
  if (allowed.includes(origin)) headers["access-control-allow-origin"] = origin;
  return headers;
}
async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(request, env) });
  if (path === "/health") return json({ status: "ok", service: "professor-lido-cloudflare-api" });
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) return fail("إعداد JWT_SECRET غير مكتمل على الخادم.", 503);

  if (path === "/api/auth/register" && request.method === "POST") {
    const body = await request.json().catch(() => null) as { email?: string; password?: string; display_name?: string } | null;
    const email = body?.email?.trim().toLowerCase() || "";
    const password = body?.password || "";
    const displayName = body?.display_name?.trim().slice(0, 80) || "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 128 || displayName.length < 2)
      return fail("أدخل بريدًا صحيحًا، واسمًا من حرفين على الأقل، وكلمة مرور من 12 حرفًا على الأقل.", 400);
    const existing = await env.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first();
    if (existing) return fail("هذا البريد مسجل بالفعل.", 409);
    const id = randomId();
    const hashed = await passwordHash(password);
    await env.DB.prepare("INSERT INTO users (id,email,display_name,password_hash,role,is_active,created_at) VALUES (?,?,?,?, 'user',1,?)")
      .bind(id, email, displayName, hashed, new Date().toISOString()).run();
    const token = await sign({ sub: id, iat: Math.floor(Date.now()/1000), exp: Math.floor(Date.now()/1000)+43200 }, env.JWT_SECRET);
    return json({ token, user: { id, email, display_name: displayName, role: "user" } }, 201);
  }

  if (path === "/api/auth/login" && request.method === "POST") {
    const body = await request.json().catch(() => null) as { email?: string; password?: string } | null;
    const email = body?.email?.trim().toLowerCase() || "";
    const user = await env.DB.prepare("SELECT id,email,display_name,password_hash,role,is_active FROM users WHERE email=?").bind(email).first<UserRow>();
    if (!user || !user.is_active || !(await verifyPassword(body?.password || "", user.password_hash))) return fail("بيانات الدخول غير صحيحة.", 401);
    const now = Math.floor(Date.now()/1000);
    const token = await sign({ sub: user.id, iat: now, exp: now+43200 }, env.JWT_SECRET);
    return json({ token, user: { id: user.id, email: user.email, display_name: user.display_name, role: user.role } });
  }

  if (path === "/api/auth/me" && request.method === "GET") {
    const auth = await requireUser(request, env); if ("response" in auth) return auth.response;
    return json({ user: { id: auth.user.id, email: auth.user.email, display_name: auth.user.display_name, role: auth.user.role } });
  }

  const auth = await requireUser(request, env); if ("response" in auth) return auth.response;
  const user = auth.user;

  if (path === "/api/conversations" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id,title,created_at FROM conversations WHERE owner_id=? ORDER BY created_at DESC LIMIT 100").bind(user.id).all();
    return json(results);
  }
  const conversationMatch = path.match(/^\/api\/conversations\/([0-9a-f-]+)$/i);
  if (conversationMatch && request.method === "GET") {
    const id = conversationMatch[1];
    const conversation = await env.DB.prepare("SELECT id,title,created_at FROM conversations WHERE id=? AND owner_id=?").bind(id,user.id).first();
    if (!conversation) return fail("المحادثة غير موجودة.",404);
    const { results } = await env.DB.prepare("SELECT id,role,content,created_at FROM messages WHERE conversation_id=? ORDER BY created_at ASC").bind(id).all();
    return json({ ...conversation, messages: results });
  }
  if (path === "/api/chat" && request.method === "POST") {
    const body = await request.json().catch(() => null) as { message?: string; conversation_id?: string | null } | null;
    const message = body?.message?.trim() || "";
    if (!message || message.length > 12000) return fail("الرسالة مطلوبة وبحد أقصى 12000 حرف.",400);
    if (!env.GEMINI_API_KEY) return fail("مفتاح مزود الذكاء الاصطناعي غير مضبوط على الخادم.",503);
    let conversationId = body?.conversation_id || randomId();
    if (body?.conversation_id) {
      const found = await env.DB.prepare("SELECT id FROM conversations WHERE id=? AND owner_id=?").bind(conversationId,user.id).first();
      if (!found) return fail("المحادثة غير موجودة.",404);
    } else {
      await env.DB.prepare("INSERT INTO conversations (id,owner_id,title,created_at) VALUES (?,?,?,?)")
        .bind(conversationId,user.id,message.slice(0,70),new Date().toISOString()).run();
    }
    const history = await env.DB.prepare("SELECT role,content FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 20").bind(conversationId).all<{role:string;content:string}>();
    const contents = [...history.results.reverse(),{role:"user",content:message}].map(m=>({role:m.role==="assistant"?"model":"user",parts:[{text:m.content}]}));
    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method:"POST",headers:{"content-type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
      body:JSON.stringify({system_instruction:{parts:[{text:"أنت المساعد الذكي في منصة البروفيسور ليدو. تحدث بالعربية المصرية بطلاقة ووضوح ما لم يطلب المستخدم لغة أخرى. كن دقيقاً ولا تدّع تنفيذ شيء لم تنفذه."}]},contents,generationConfig:{temperature:0.7,maxOutputTokens:1800}})
    });
    if (!response.ok) return fail("تعذر الحصول على رد من مزود الذكاء الاصطناعي. راجع سجلات Worker.",502);
    const data = await response.json<any>();
    const answer = (data.candidates?.[0]?.content?.parts || []).map((p:any)=>p.text||"").join("").trim();
    if (!answer) return fail("عاد مزود الذكاء الاصطناعي برد فارغ.",502);
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO messages (id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?)").bind(randomId(),conversationId,"user",message,now),
      env.DB.prepare("INSERT INTO messages (id,conversation_id,role,content,created_at) VALUES (?,?,?,?,?)").bind(randomId(),conversationId,"assistant",answer,new Date(Date.now()+1).toISOString())
    ]);
    return json({ conversation_id:conversationId, reply:answer });
  }
  if (path === "/api/projects" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT id,name,description,created_at FROM projects WHERE owner_id=? ORDER BY created_at DESC").bind(user.id).all();
    return json(results);
  }
  if (path === "/api/projects" && request.method === "POST") {
    const body = await request.json().catch(()=>null) as {name?:string;description?:string} | null;
    const name = body?.name?.trim() || "", description = body?.description?.trim() || "";
    if (!name || name.length>160 || description.length>4000) return fail("اسم المشروع مطلوب، والوصف يجب ألا يتجاوز 4000 حرف.",400);
    const id=randomId(), createdAt=new Date().toISOString();
    await env.DB.prepare("INSERT INTO projects (id,owner_id,name,description,created_at) VALUES (?,?,?,?,?)").bind(id,user.id,name,description,createdAt).run();
    return json({id,name,description,created_at:createdAt},201);
  }
  if (conversationMatch && request.method === "DELETE") {
    const id = conversationMatch[1];
    const result = await env.DB.prepare("DELETE FROM conversations WHERE id=? AND owner_id=?").bind(id,user.id).run();
    if (!result.meta.changes) return fail("المحادثة غير موجودة.",404);
    return json({ success:true });
  }
  const projectMatch = path.match(/^\/api\/projects\/([0-9a-f-]+)$/i);
  if (projectMatch && request.method === "PATCH") {
    const id = projectMatch[1];
    const body = await request.json().catch(()=>null) as {name?:string;description?:string} | null;
    const name = body?.name?.trim() || "", description = body?.description?.trim() || "";
    if (!name || name.length>160 || description.length>4000) return fail("اسم المشروع مطلوب، والوصف يجب ألا يتجاوز 4000 حرف.",400);
    const result = await env.DB.prepare("UPDATE projects SET name=?,description=? WHERE id=? AND owner_id=?").bind(name,description,id,user.id).run();
    if (!result.meta.changes) return fail("المشروع غير موجود.",404);
    return json({ success:true,id,name,description });
  }
  if (projectMatch && request.method === "DELETE") {
    const result = await env.DB.prepare("DELETE FROM projects WHERE id=? AND owner_id=?").bind(projectMatch[1],user.id).run();
    if (!result.meta.changes) return fail("المشروع غير موجود.",404);
    return json({ success:true });
  }
  return fail("المسار غير موجود.",404);
}
export default { async fetch(request: Request, env: Env) {
  try {
    const response = await handle(request,env);
    const headers = new Headers(response.headers);
    for (const [k,v] of Object.entries(cors(request,env))) headers.set(k,v);
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  } catch (error) {
    console.error("Professor Lido API error",error);
    return fail("حدث خطأ داخلي. راجع سجلات Cloudflare Worker.",500);
  }
}};
