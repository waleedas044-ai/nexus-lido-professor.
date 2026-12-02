export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/chat/stream") return streamChat(request, env, url);
    if (url.pathname === "/api/image/edit") return editImage(request, env, url);
    if (url.pathname === "/api/telemetry") return telemetry(request, env);
    if (url.pathname === "/api/site-config" && request.method === "GET") return json(publicSettings(await readSettings(env)), 200);
    if (url.pathname === "/api/admin/login") return adminLogin(request, env);
    if (url.pathname.startsWith("/api/admin/")) return adminApi(request, env, url.pathname);

    if (url.pathname === "/api/intent" || url.pathname === "/api/chat") {
      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) {
        return json({ error: "Origin not allowed." }, 403);
      }

      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: corsHeaders(url.origin)
        });
      }

      if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405);
      }

      const gate = await chatGate(env);
      if (gate) return gate;

      if (!env.GEMINI_API_KEY) {
        return json({ error: "Gemini is not configured. Add GEMINI_API_KEY as a Cloudflare Secret." }, 503);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Please send valid JSON." }, 400);
      }

      const goal = typeof body?.goal === "string" ? body.goal.trim() : "";
      const language = body?.language === "en" ? "English" : "Arabic (Egyptian Arabic)";

      if (!goal) return json({ error: "Write your goal first." }, 400);
      if (goal.length > 8000) {
        return json({ error: "Your message is too long. Keep it under 8000 characters." }, 413);
      }

      await countChat(env);
      const settings = await readSettings(env);
      const prompt = [
        "You are The Professor Lido, a thoughtful, capable, natural conversational AI assistant.",
        "Respond in " + language + " and match the user's tone naturally without being rude or overly formal.",
        "Answer directly and concisely first. Avoid unnecessary introductions and repeated conclusions.",
        "Support brainstorming, explanations, writing, coding help, project planning, analysis, and creative collaboration. Ask a concise clarifying question only when it materially improves the answer.",
        "Use structured steps only when they genuinely help. Do not pretend to browse, edit files, execute code, modify images, or access accounts unless a connected tool actually did so.",
        "Respect safety, privacy, age-appropriate guidance, and avoid requesting passwords, API keys, or other secrets.",
        "Conversation context and latest user message: " + goal
      ].join("\n");

      const primaryModel = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const fallbackModel = env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";
      const models = [...new Set([primaryModel, fallbackModel])];
      let lastFailure = null;

      for (let index = 0; index < models.length; index++) {
        const model = models[index];

        try {
          const upstream = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/" +
              encodeURIComponent(model) +
              ":generateContent",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": env.GEMINI_API_KEY
              },
              body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                  temperature: 0.65,
                  maxOutputTokens: Math.max(256, Math.min(500, Number(settings.maxOutputTokens) || 400))
                }
              })
            }
          );

          const data = await upstream.json().catch(() => ({}));

          if (!upstream.ok) {
            const providerMessage = typeof data?.error?.message === "string"
              ? data.error.message.slice(0, 400)
              : "No provider error message";
            console.error("Gemini API error:", {
              model,
              status: upstream.status,
              code: data?.error?.status || "UNKNOWN",
              message: providerMessage
            });

            lastFailure = {
              status: upstream.status,
              model,
              code: data?.error?.status || "UNKNOWN",
              message: providerMessage
            };

            // Google may temporarily overload a model. Try the configured
            // fallback model only for capacity/service-unavailable responses.
            if (upstream.status === 503 && index < models.length - 1) {
              continue;
            }

            const publicMessage = upstream.status === 429
              ? "Gemini usage limit reached. Check your Google AI Studio quota and try again later."
              : upstream.status === 401 || upstream.status === 403
                ? "Gemini rejected the API key or its access. Check the key and project in Google AI Studio."
                : upstream.status === 503
                  ? "Gemini is temporarily busy. Please try again shortly."
                  : "Gemini request failed. Check the provider status below.";

            return json({
              error: publicMessage,
              providerStatus: upstream.status,
              providerCode: data?.error?.status || null,
              model
            }, upstream.status === 429 ? 429 : 502);
          }

          const answer = data?.candidates
            ?.flatMap(candidate => Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [])
            ?.filter(part => typeof part.text === "string")
            ?.map(part => part.text)
            .join("\n")
            .trim();

          if (!answer) {
            console.error("Gemini returned no text:", {
              model,
              finishReason: data?.candidates?.[0]?.finishReason || "unknown"
            });
            return json({
              error: "Gemini returned an empty answer. Please try again.",
              model,
              finishReason: data?.candidates?.[0]?.finishReason || "unknown"
            }, 502);
          }

          return json({ answer, model }, 200);
        } catch (error) {
          console.error("Gemini request failed:", {
            model,
            name: error?.name || "Error"
          });
          lastFailure = {
            status: 0,
            model,
            code: "NETWORK_ERROR",
            message: "The request could not reach the Gemini API."
          };

          if (index < models.length - 1) continue;
        }
      }

      return json({
        error: "Gemini could not answer. Please try again shortly.",
        providerStatus: lastFailure?.status || 0,
        providerCode: lastFailure?.code || "UNKNOWN",
        model: lastFailure?.model || primaryModel
      }, 502);
    }

    const disabledPage = await featureGate(url.pathname, env);
    if (disabledPage) return disabledPage;
    return env.ASSETS.fetch(request);
  }
};

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

function json(payload, status) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

const ADMIN_DEFAULTS = {
  siteTitle: "Professor Lido | وليد أشرف",
  description: "ليدو — Professor Lido، منصة الذكاء الاصطناعي وأدوات الإبداع من تطوير وليد أشرف.",
  announcement: "", maintenance: false, featureChat: true, featureStudio: true,
  featureFiles: true, featureCode: true, maxOutputTokens: 400
};

async function streamChat(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "Origin not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(url.origin) });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const gate = await chatGate(env); if (gate) return gate;
  if (!env.GEMINI_API_KEY) return json({ error: "Gemini is not configured. Add GEMINI_API_KEY as a Cloudflare Secret." }, 503);
  let body; try { body = await request.json(); } catch { return json({ error: "Please send valid JSON." }, 400); }
  const goal = typeof body?.goal === "string" ? body.goal.trim() : "";
  const attachments = Array.isArray(body?.attachments) ? body.attachments : [];
  if (!goal && !attachments.length) return json({ error: "Write a message or attach a supported file." }, 400);
  if (goal.length > 8000) return json({ error: "Your message is too long. Keep it under 8000 characters." }, 413);
  const imageParts = [];
  let totalBytes = 0;
  for (const file of attachments) {
    const mimeType = typeof file?.mimeType === "string" ? file.mimeType.toLowerCase() : "";
    const data = typeof file?.data === "string" ? file.data : "";
    if (!["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"].includes(mimeType)) {
      return json({ error: "Supported attachments are JPG, PNG, WEBP, GIF, and PDF." }, 415);
    }
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return json({ error: "Attachment data is invalid." }, 400);
    const bytes = Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
    totalBytes += bytes;
    if (bytes > 5 * 1024 * 1024 || totalBytes > 8 * 1024 * 1024) return json({ error: "Each file must be under 5 MB and all attachments together under 8 MB." }, 413);
    imageParts.push({ inlineData: { mimeType, data } });
  }
  await countChat(env);
  const settings = await readSettings(env);
  const language = body.language === "en" ? "English" : "Arabic (Egyptian Arabic)";
  const prompt = [
    "You are Professor Lido, a thoughtful, capable, natural conversational AI assistant.",
    "Respond in " + language + " and match the user's tone naturally without being rude or overly formal.",
    "Understand the full conversation context supplied by the user. Be fluent, clear, nuanced, and helpful; answer the actual question rather than forcing every reply into a plan.",
    "Support explanations, writing, coding, planning, analysis, and creative collaboration. Ask one short clarifying question only if essential.",
    "Do not pretend to browse, edit files, execute code, modify images, or access accounts unless a connected tool actually did so.",
    "Respect safety, privacy, and age-appropriate guidance. Never request passwords or API keys.",
    "Conversation context and latest user message: " + goal
  ].join("\n");
  const models = [...new Set([env.GEMINI_MODEL || "gemini-3.5-flash-lite", env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite"])];
  for (let i = 0; i < models.length; i++) {
    try {
      const upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(models[i]) + ":streamGenerateContent?alt=sse", {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }, ...imageParts] }], generationConfig: { temperature: 0.65, maxOutputTokens: Math.max(256, Math.min(500, Number(settings.maxOutputTokens) || 400)) } })
      });
      if (!upstream.ok) {
        const data = await upstream.json().catch(() => ({}));
        if (upstream.status === 503 && i < models.length - 1) continue;
        const message = upstream.status === 429 ? "Gemini usage limit reached. Check your quota." : upstream.status === 503 ? "Gemini is temporarily busy. Try again shortly." : "Gemini request failed.";
        return json({ error: message, providerStatus: upstream.status, model: models[i] }, upstream.status === 429 ? 429 : 502);
      }
      return new Response(upstream.body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no" } });
    } catch { if (i === models.length - 1) return json({ error: "Gemini could not start streaming. Try again shortly." }, 502); }
  }
  return json({ error: "Gemini could not start streaming. Try again shortly." }, 502);
}

async function editImage(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "Origin not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(url.origin) });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const gate = await chatGate(env);
  if (gate) return gate;
  if (!env.AI || typeof env.AI.run !== "function") {
    return json({ error: "خدمة توليد الصور في Cloudflare AI غير مفعّلة. راجع ربط AI في إعدادات Worker." }, 503);
  }

  let body;
  try { body = await request.json(); }
  catch { return json({ error: "Please send valid JSON." }, 400); }

  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const image = body?.image;
  const mimeType = typeof image?.mimeType === "string" ? image.mimeType.toLowerCase() : "";
  const data = typeof image?.data === "string" ? image.data : "";
  if (!prompt) return json({ error: "اكتب وصف التعديل المطلوب على الصورة." }, 400);
  if (prompt.length > 3000) return json({ error: "وصف التعديل طويل جدًا." }, 413);
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) return json({ error: "اختار صورة JPG أو PNG أو WEBP للتعديل." }, 415);
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return json({ error: "بيانات الصورة غير صحيحة." }, 400);

  const bytesLength = Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (bytesLength > 5 * 1024 * 1024) return json({ error: "الصورة لازم تكون أقل من 5MB." }, 413);
  if (bytesLength > 900 * 1024) return json({ error: "الصورة كبيرة على خدمة التعديل. صغّرها إلى أقل من 900KB وحاول مرة أخرى." }, 413);

  const editPrompt = [
    "Edit the supplied source image directly. Return a finished edited image, not text, instructions, or a description.",
    "Treat the input image as the source and preserve the subject's identity and recognizable facial features unless the user specifically asks to change them.",
    "Apply this edit faithfully and keep the image coherent and high quality:",
    prompt
  ].join("\n");

  try {
    const imageBytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    const form = new FormData();
    form.append("prompt", editPrompt);
    form.append("input_image_0", new Blob([imageBytes], { type: mimeType }), "source-image");
    form.append("width", "1024");
    form.append("height", "1024");
    form.append("guidance", "4");

    // Workers AI FLUX.2 Klein expects multipart form data for prompt + reference image.
    // Passing a Request body preserves the generated multipart boundary.
    const multipartRequest = new Request("https://multipart.invalid", { method: "POST", body: form });
    const model = env.CLOUDFLARE_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b";
    const result = await env.AI.run(model, {
      multipart: {
        body: multipartRequest.body,
        contentType: multipartRequest.headers.get("content-type")
      }
    });

    let imageBase64 = "";
    if (typeof result?.image === "string") {
      imageBase64 = result.image;
    } else if (result?.image instanceof ArrayBuffer) {
      imageBase64 = bytesToBase64(new Uint8Array(result.image));
    } else if (ArrayBuffer.isView(result?.image)) {
      imageBase64 = bytesToBase64(new Uint8Array(result.image.buffer, result.image.byteOffset, result.image.byteLength));
    } else if (result?.image?.data && typeof result.image.data === "string") {
      imageBase64 = result.image.data;
    }

    if (!imageBase64) {
      console.error("Cloudflare image model returned no image data", { model });
      return json({ error: "موديل الصور رجّع استجابة من غير صورة. جرّب وصف تعديل أبسط أو أعد المحاولة." }, 502);
    }
    return json({ image: imageBase64, mimeType: "image/png", model }, 200);
  } catch (error) {
    const message = String(error?.message || "");
    console.error("Cloudflare image edit failed:", { model: env.CLOUDFLARE_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b", error: message.slice(0, 300) });
    if (/quota|limit|billing|payment|neurons/i.test(message)) {
      return json({ error: "حصة Cloudflare Workers AI انتهت أو تحتاج تفعيل الفوترة. جرّب بعد تجدد الحصة." }, 429);
    }
    return json({ error: "تعذّر تعديل الصورة عبر Cloudflare AI. تأكد من تفعيل Workers AI في حساب Cloudflare ثم جرّب مرة أخرى." }, 502);
  }
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function chatGate(env) {
  const s = await readSettings(env);
  if (s.maintenance) return json({ error: "الموقع تحت الصيانة حاليًا. جرّب بعد قليل." }, 503);
  if (!s.featureChat) return json({ error: "المحادثة متوقفة مؤقتًا من لوحة الإدارة." }, 503);
  return null;
}
async function telemetry(request, env) {
  if (request.method !== "POST" || !env.ADMIN_KV) return new Response(null, { status: 204 });
  try {
    const body = await request.json(), path = typeof body.path === "string" ? body.path.slice(0, 100).replace(/[^a-zA-Z0-9/_-]/g, "") || "/" : "/";
    const day = new Date().toISOString().slice(0, 10);
    await increment(env.ADMIN_KV, "views:" + day);
    await increment(env.ADMIN_KV, "page:" + day + ":" + path);
  } catch {}
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
async function countChat(env) {
  if (!env.ADMIN_KV) return;
  const day = new Date().toISOString().slice(0, 10);
  try { await increment(env.ADMIN_KV, "chats:" + day); await increment(env.ADMIN_KV, "chats:total"); } catch {}
}
async function increment(kv, key) {
  const n = Number(await kv.get(key) || 0) + 1;
  await kv.put(key, String(n), { expirationTtl: 34560000 });
}
async function readSettings(env) {
  if (!env.ADMIN_KV) return { ...ADMIN_DEFAULTS };
  try { const s = await env.ADMIN_KV.get("settings", "json"); return s ? { ...ADMIN_DEFAULTS, ...s } : { ...ADMIN_DEFAULTS }; }
  catch { return { ...ADMIN_DEFAULTS }; }
}
function publicSettings(s) {
  return { siteTitle: s.siteTitle, description: s.description, announcement: s.announcement, maintenance: !!s.maintenance,
    featureChat: !!s.featureChat, featureStudio: !!s.featureStudio, featureFiles: !!s.featureFiles, featureCode: !!s.featureCode };
}
async function adminLogin(request, env) {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!env.ADMIN_TOKEN || String(env.ADMIN_TOKEN).length < 32) return json({ error: "أضف ADMIN_TOKEN كـ Cloudflare Secret بطول 32 حرفًا على الأقل." }, 503);
  let b; try { b = await request.json(); } catch { return json({ error: "بيانات غير صحيحة." }, 400); }
  if (!safeEqual(String(b.token || ""), String(env.ADMIN_TOKEN))) return json({ error: "رمز الإدارة غير صحيح." }, 401);
  if (!env.ADMIN_KV) return json({ error: "تم التحقق، لكن اربط KV namespace باسم ADMIN_KV لحفظ الإعدادات والإحصائيات." }, 503);
  return json({ ok: true });
}
async function adminApi(request, env, path) {
  if (!env.ADMIN_TOKEN || String(env.ADMIN_TOKEN).length < 32) return json({ error: "ADMIN_TOKEN must be configured as a 32+ character Cloudflare secret." }, 503);
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(token, String(env.ADMIN_TOKEN))) return json({ error: "Unauthorized." }, 401);
  if (!env.ADMIN_KV) return json({ error: "Cloudflare KV binding ADMIN_KV is required." }, 503);
  if (path === "/api/admin/overview" && request.method === "GET") {
    const today = new Date().toISOString().slice(0, 10), s = await readSettings(env);
    const stats = { todayViews: Number(await env.ADMIN_KV.get("views:" + today) || 0), todayChats: Number(await env.ADMIN_KV.get("chats:" + today) || 0), totalChats: Number(await env.ADMIN_KV.get("chats:total") || 0), last7: [] };
    for (let i = 6; i >= 0; i--) { const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10); stats.last7.push({ date: d, views: Number(await env.ADMIN_KV.get("views:" + d) || 0), chats: Number(await env.ADMIN_KV.get("chats:" + d) || 0) }); }
    return json({ settings: s, stats, services: { geminiConfigured: !!env.GEMINI_API_KEY, persistentStorage: true } });
  }
  if (path === "/api/admin/settings" && request.method === "GET") return json({ settings: await readSettings(env) });
  if (path === "/api/admin/settings" && request.method === "PUT") {
    let b; try { b = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
    const next = { siteTitle: clean(b.siteTitle, 90, ADMIN_DEFAULTS.siteTitle), description: clean(b.description, 300, ADMIN_DEFAULTS.description), announcement: clean(b.announcement, 220, ""),
      maintenance: !!b.maintenance, featureChat: b.featureChat !== false, featureStudio: b.featureStudio !== false, featureFiles: b.featureFiles !== false, featureCode: b.featureCode !== false,
      maxOutputTokens: Math.max(256, Math.min(800, Number(b.maxOutputTokens) || 650)) };
    await env.ADMIN_KV.put("settings", JSON.stringify(next));
    return json({ ok: true, settings: next });
  }
  return json({ error: "Not found." }, 404);
}
function clean(v, max, fallback) { return typeof v === "string" ? v.trim().slice(0, max) : fallback; }
function safeEqual(a, b) {
  let diff = a.length ^ b.length, len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return diff === 0;
}

async function featureGate(path, env) {
  const feature = path === "/chat.html" ? "featureChat" : path === "/studio.html" ? "featureStudio" : path === "/files.html" ? "featureFiles" : path === "/code.html" ? "featureCode" : null;
  if (!feature) return null;
  const settings = await readSettings(env);
  if (settings[feature] === false) return new Response("This service is temporarily disabled by the site administrator.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  return null;
}
