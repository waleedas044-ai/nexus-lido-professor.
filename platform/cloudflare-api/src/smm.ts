type SmmEnv = { DB: D1Database; SMM_ENCRYPTION_KEY?: string };
type SmmUser = { id: string; role: string };
type ProviderService = {
  service: number; name: string; type?: string; category?: string; rate: string | number;
  min: string | number; max: string | number; refill?: boolean; cancel?: boolean;
};
const SMM_API_URL = "https://kd1s.com/api/v2";
const smmJson = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const smmFail = (message: string, status = 400) => smmJson({ error: message }, status);
const enc = new TextEncoder();
const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const fromB64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4)), c => c.charCodeAt(0));
async function smmKey(secret: string) {
  if (secret.length < 32) throw new Error("SMM_ENCRYPTION_KEY must contain at least 32 characters.");
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
async function encryptProviderKey(value: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await smmKey(secret), enc.encode(value));
  return { iv: toB64(iv), ciphertext: toB64(new Uint8Array(ciphertext)) };
}
async function decryptProviderKey(iv: string, ciphertext: string, secret: string) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, await smmKey(secret), fromB64(ciphertext));
  return new TextDecoder().decode(plain);
}
async function providerConfig(env: SmmEnv) {
  return env.DB.prepare("SELECT api_key_ciphertext,api_key_iv,enabled,updated_at FROM smm_provider_config WHERE id=1")
    .first<{api_key_ciphertext:string;api_key_iv:string;enabled:number;updated_at:string}>();
}
async function providerCall(env: SmmEnv, action: string, extra: Record<string,string> = {}) {
  const config = await providerConfig(env);
  if (!config || !config.enabled) throw new Error("لم يتم تفعيل اتصال مزود الخدمة من لوحة الأدمن.");
  if (!env.SMM_ENCRYPTION_KEY) throw new Error("إعداد تشفير مفتاح المزود غير مكتمل على الخادم.");
  const key = await decryptProviderKey(config.api_key_iv, config.api_key_ciphertext, env.SMM_ENCRYPTION_KEY);
  const body = new URLSearchParams({ key, action, ...extra });
  const response = await fetch(SMM_API_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body, cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("تعذر الاتصال بمزود الخدمة (HTTP " + response.status + ").");
  const data = await response.json() as any;
  if (data && typeof data === "object" && !Array.isArray(data) && data.error) {
    throw new Error(String(data.error).slice(0, 240));
  }
  return data;
}
function safeService(item: ProviderService) {
  const serviceId = Number(item.service), rate = Number(item.rate), min = Number(item.min), max = Number(item.max);
  if (!Number.isSafeInteger(serviceId) || serviceId < 1 || !Number.isFinite(rate) || rate < 0 ||
      !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min ||
      typeof item.name !== "string" || !item.name.trim()) return null;
  return {
    serviceId, name: item.name.slice(0, 180), type: String(item.type || "").slice(0, 80),
    category: String(item.category || "عام").slice(0, 100), rate, min, max,
    refill: item.refill === true, cancel: item.cancel === true
  };
}
async function adminOverview(env: SmmEnv) {
  const [config, totals, enabled] = await Promise.all([
    providerConfig(env),
    env.DB.prepare("SELECT COUNT(*) AS total FROM smm_services").first<{total:number}>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM smm_services WHERE active=1").first<{total:number}>()
  ]);
  return { provider: { configured: !!config, enabled: !!config?.enabled, keyHint: config ? "••••••••" : "", updatedAt: config?.updated_at || null },
    services: { total: totals?.total || 0, active: enabled?.total || 0 } };
}
export async function handleSmm(request: Request, env: SmmEnv, user: SmmUser): Promise<Response | null> {
  const url = new URL(request.url), path = url.pathname, method = request.method.toUpperCase();
  if (!path.startsWith("/api/smm/")) return null;
  if (path === "/api/smm/catalog" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT service_id,name,type,category,provider_rate,min_quantity,max_quantity,refill_enabled,cancel_enabled,sell_rate FROM smm_services WHERE active=1 ORDER BY category,name LIMIT 1000"
    ).all();
    return smmJson({ services: results });
  }
  if (!path.startsWith("/api/smm/admin/")) return smmFail("المسار غير موجود.", 404);
  if (user.role !== "admin") return smmFail("هذه العملية تتطلب صلاحية مسؤول.", 403);

  if (path === "/api/smm/admin/overview" && method === "GET") return smmJson(await adminOverview(env));
  if (path === "/api/smm/admin/provider" && method === "GET") return smmJson((await adminOverview(env)).provider);
  if (path === "/api/smm/admin/provider" && method === "PUT") {
    const body = await request.json().catch(() => null) as { api_key?: unknown; enabled?: unknown } | null;
    const apiKey = typeof body?.api_key === "string" ? body.api_key.trim() : "";
    const enabled = body?.enabled === true;
    const old = await providerConfig(env);
    if (!apiKey && !old) return smmFail("أدخل مفتاح API أولًا.");
    if (apiKey && (apiKey.length < 12 || apiKey.length > 512)) return smmFail("مفتاح API غير صالح.");
    if (!env.SMM_ENCRYPTION_KEY || env.SMM_ENCRYPTION_KEY.length < 32) return smmFail("يجب إعداد SMM_ENCRYPTION_KEY كـ Secret في Cloudflare أولًا.", 503);
    let encrypted = old ? { iv: old.api_key_iv, ciphertext: old.api_key_ciphertext } : null;
    if (apiKey) encrypted = await encryptProviderKey(apiKey, env.SMM_ENCRYPTION_KEY);
    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO smm_provider_config (id,api_key_ciphertext,api_key_iv,enabled,created_at,updated_at) VALUES (1,?,?,?, ?,?) ON CONFLICT(id) DO UPDATE SET api_key_ciphertext=excluded.api_key_ciphertext,api_key_iv=excluded.api_key_iv,enabled=excluded.enabled,updated_at=excluded.updated_at"
    ).bind(encrypted!.ciphertext, encrypted!.iv, enabled ? 1 : 0, now, now).run();
    return smmJson({ success: true, provider: (await adminOverview(env)).provider });
  }
  if (path === "/api/smm/admin/provider/test" && method === "POST") {
    try {
      const balance = await providerCall(env, "balance");
      if (!balance || typeof balance !== "object" || !("balance" in balance)) return smmFail("استجابة الرصيد غير متوقعة من المزود.", 502);
      return smmJson({ connected: true, balance: String((balance as any).balance), currency: String((balance as any).currency || "USD") });
    } catch (error) { return smmFail(error instanceof Error ? error.message : "فشل اختبار الاتصال.", 502); }
  }
  if (path === "/api/smm/admin/sync" && method === "POST") {
    try {
      const data = await providerCall(env, "services");
      if (!Array.isArray(data)) return smmFail("قائمة الخدمات الواردة من المزود غير صالحة.", 502);
      const now = new Date().toISOString();
      let synced = 0, skipped = 0;
      const statements: D1PreparedStatement[] = [];
      for (const raw of data.slice(0, 3000)) {
        const item = safeService(raw as ProviderService);
        if (!item) { skipped++; continue; }
        statements.push(env.DB.prepare(
          "INSERT INTO smm_services (service_id,name,type,category,provider_rate,min_quantity,max_quantity,refill_enabled,cancel_enabled,active,sell_rate,synced_at) VALUES (?,?,?,?,?,?,?,?,?,0,NULL,?) ON CONFLICT(service_id) DO UPDATE SET name=excluded.name,type=excluded.type,category=excluded.category,provider_rate=excluded.provider_rate,min_quantity=excluded.min_quantity,max_quantity=excluded.max_quantity,refill_enabled=excluded.refill_enabled,cancel_enabled=excluded.cancel_enabled,synced_at=excluded.synced_at"
        ).bind(item.serviceId,item.name,item.type,item.category,item.rate,item.min,item.max,item.refill?1:0,item.cancel?1:0,now));
      }
      for (let offset = 0; offset < statements.length; offset += 100) {
        await env.DB.batch(statements.slice(offset, offset + 100));
      }
      synced = statements.length;
      return smmJson({ success: true, synced, skipped, message: "تمت المزامنة. الخدمات الجديدة مخفية حتى يراجعها الأدمن ويحدد أسعارها." });
    } catch (error) { return smmFail(error instanceof Error ? error.message : "فشلت المزامنة.", 502); }
  }
  if (path === "/api/smm/admin/provider/status" && method === "POST") {
    const body = await request.json().catch(() => null) as { order?: unknown; orders?: unknown } | null;
    const one = typeof body?.order === "string" || typeof body?.order === "number" ? String(body.order).trim() : "";
    const many = Array.isArray(body?.orders) ? body.orders.map(String).map(x=>x.trim()).filter(Boolean) : [];
    if (!!one === (many.length > 0) || (many.length > 100) || (one && !/^\\d{1,30}$/.test(one)) || many.some(x=>!/^\\d{1,30}$/.test(x))) return smmFail("أدخل رقم طلب واحد أو قائمة تصل إلى 100 رقم.");
    try {
      const data = await providerCall(env, "status", one ? { order: one } : { orders: many.join(",") });
      return smmJson({ result: data });
    } catch (error) { return smmFail(error instanceof Error ? error.message : "تعذر جلب حالة الطلب.", 502); }
  }
  if (path === "/api/smm/admin/provider/refill" && method === "POST") {
    const body = await request.json().catch(() => null) as { order?: unknown; orders?: unknown } | null;
    const one = typeof body?.order === "string" || typeof body?.order === "number" ? String(body.order).trim() : "";
    const many = Array.isArray(body?.orders) ? body.orders.map(String).map(x=>x.trim()).filter(Boolean) : [];
    if (!!one === (many.length > 0) || many.length > 100 || (one && !/^\\d{1,30}$/.test(one)) || many.some(x=>!/^\\d{1,30}$/.test(x))) return smmFail("أدخل رقم طلب واحد أو قائمة تصل إلى 100 رقم.");
    try {
      const data = await providerCall(env, "refill", one ? { order: one } : { orders: many.join(",") });
      return smmJson({ result: data });
    } catch (error) { return smmFail(error instanceof Error ? error.message : "تعذر إنشاء طلب التعويض.", 502); }
  }
  if (path === "/api/smm/admin/provider/refill-status" && method === "POST") {
    const body = await request.json().catch(() => null) as { refill?: unknown; refills?: unknown } | null;
    const one = typeof body?.refill === "string" || typeof body?.refill === "number" ? String(body.refill).trim() : "";
    const many = Array.isArray(body?.refills) ? body.refills.map(String).map(x=>x.trim()).filter(Boolean) : [];
    if (!!one === (many.length > 0) || many.length > 100 || (one && !/^\\d{1,30}$/.test(one)) || many.some(x=>!/^\\d{1,30}$/.test(x))) return smmFail("أدخل رقم تعويض واحد أو قائمة تصل إلى 100 رقم.");
    try {
      const data = await providerCall(env, "refill_status", one ? { refill: one } : { refills: many.join(",") });
      return smmJson({ result: data });
    } catch (error) { return smmFail(error instanceof Error ? error.message : "تعذر جلب حالة التعويض.", 502); }
  }
  if (path === "/api/smm/admin/provider/cancel" && method === "POST") {
    const body = await request.json().catch(() => null) as { orders?: unknown } | null;
    const orders = Array.isArray(body?.orders) ? body.orders.map(String).map(x=>x.trim()).filter(Boolean) : [];
    if (!orders.length || orders.length > 100 || orders.some(x=>!/^\\d{1,30}$/.test(x))) return smmFail("أدخل قائمة صحيحة من 1 إلى 100 رقم طلب.");
    try {
      const data = await providerCall(env, "cancel", { orders: orders.join(",") });
      return smmJson({ result: data });
    } catch (error) { return smmFail(error instanceof Error ? error.message : "تعذر إرسال طلب الإلغاء.", 502); }
  }
  if (path === "/api/smm/admin/services" && method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM smm_services ORDER BY category,name LIMIT 3000").all();
    return smmJson({ services: results });
  }
  const serviceMatch = path.match(/^\/api\/smm\/admin\/services\/(\d+)$/);
  if (serviceMatch && method === "PATCH") {
    const id = Number(serviceMatch[1]);
    const body = await request.json().catch(() => null) as { active?: unknown; sell_rate?: unknown } | null;
    const current = await env.DB.prepare("SELECT service_id,provider_rate FROM smm_services WHERE service_id=?").bind(id).first<{service_id:number;provider_rate:number}>();
    if (!current) return smmFail("الخدمة غير موجودة.", 404);
    const active = body?.active === true ? 1 : body?.active === false ? 0 : null;
    const sellRate = body?.sell_rate === null || body?.sell_rate === "" || body?.sell_rate === undefined ? null : Number(body.sell_rate);
    if (sellRate !== null && (!Number.isFinite(sellRate) || sellRate < 0 || sellRate > 1_000_000)) return smmFail("سعر البيع غير صالح.");
    if (Object.prototype.hasOwnProperty.call(body || {}, "sell_rate")) {
      await env.DB.prepare("UPDATE smm_services SET active=COALESCE(?,active),sell_rate=? WHERE service_id=?")
        .bind(active, sellRate, id).run();
    } else {
      await env.DB.prepare("UPDATE smm_services SET active=COALESCE(?,active) WHERE service_id=?")
        .bind(active, id).run();
    }
    return smmJson({ success: true });
  }
  return smmFail("المسار غير موجود.", 404);
}
