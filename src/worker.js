export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/chat/stream") return streamChat(request, env, url);
    if (url.pathname === "/api/image/edit") return editImage(request, env, url);
    if (url.pathname === "/api/image/enhance") return enhanceImagePrompt(request, env, url);
    if (url.pathname === "/api/image/generate") return generateImage(request, env, url);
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

async function enhanceImagePrompt(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "Origin not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(url.origin) });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const gate = await studioGate(env);
  if (gate) return gate;
  if (!env.AI || typeof env.AI.run !== "function") return json({ error: "Workers AI غير مربوط." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "بيانات الطلب غير صحيحة." }, 400); }
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const mode = body?.mode === "edit" ? "edit" : "generate";
  if (prompt.length < 3) return json({ error: "اكتب وصفًا أوضح أولًا." }, 400);
  if (prompt.length > 1800) return json({ error: "الوصف طويل جدًا." }, 413);
  try {
    const result = await env.AI.run("@cf/meta/llama-3.2-3b-instruct", {
      messages: [
        { role: "system", content: "You are a precision image-prompt editor. Convert the user's request into one concise, detailed English image prompt. Preserve the exact requested subjects, count, composition, colors, setting, style, camera angle, and constraints. Never invent people, animals, objects, text, logos, scenery, or background elements that the user did not request. For a simple request, keep the image simple. Do not add decorative extras. If editing a supplied image, explicitly preserve identity, face, pose, framing, lighting, and every unrequested detail; change only what the user explicitly asks to change. Return only the final image prompt, with no explanation, headings, or quotation marks." },
        { role: "user", content: (mode === "edit" ? "This is an image-edit instruction: " : "This is a text-to-image request: ") + prompt }
      ],
      max_tokens: 220,
      temperature: 0.15
    });
    const enhanced = String(result?.response || result?.output || "").trim();
    if (!enhanced || enhanced.length < 8) return json({ error: "مساعد تحسين الوصف لم يُرجع نتيجة. جرّب مرة أخرى." }, 502);
    return json({ prompt: enhanced.slice(0, 1800) }, 200);
  } catch (error) {
    const message = String(error?.message || error || "Unknown error").replace(/[\\r\\n\\t]+/g, " ").slice(0, 220);
    console.error("Prompt enhancement failed:", { message });
    return json({ error: "تعذّر تحسين الوصف الآن: " + message }, 502);
  }
}

async function editImage(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "Origin not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(url.origin) });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const gate = await studioGate(env);
  if (gate) return gate;
  if (!env.AI || typeof env.AI.run !== "function") return json({ error: "Workers AI غير مربوط بالموقع." }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: "بيانات الطلب غير صحيحة." }, 400); }
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const image = body?.image;
  const mimeType = typeof image?.mimeType === "string" ? image.mimeType.toLowerCase() : "";
  const data = typeof image?.data === "string" ? image.data : "";
  const width = Number.isInteger(body?.width) ? Math.max(256, Math.min(1024, body.width)) : 1024;
  const height = Number.isInteger(body?.height) ? Math.max(256, Math.min(1024, body.height)) : 1024;
  if (prompt.length < 3) return json({ error: "اكتب التعديل المطلوب بوضوح." }, 400);
  if (prompt.length > 1800) return json({ error: "وصف التعديل طويل جدًا." }, 413);
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) return json({ error: "اختار صورة JPG أو PNG أو WEBP." }, 415);
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return json({ error: "بيانات الصورة غير صحيحة." }, 400);
  const bytesLength = Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (bytesLength > 900 * 1024) return json({ error: "الصورة بعد التصغير لازم تكون أقل من 900KB." }, 413);
  const quotaGate = await reserveStudioImageQuota(request, env);
  if (quotaGate) return quotaGate;

  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const form = new FormData();
    form.set("prompt", "Edit the provided image. Preserve the original subject identity, facial features, pose, framing, camera perspective, lighting, and all details not explicitly requested. Make only the requested changes. Do not add unrelated objects, people, animals, text, or background elements. User's exact edit request: " + prompt);
    form.set("input_image_0", new Blob([bytes], { type: mimeType }), "source-image");
    form.set("guidance", "4.5");
    form.set("width", String(width));
    form.set("height", String(height));
    const multipart = new Response(form);
    const result = await env.AI.run("@cf/black-forest-labs/flux-2-klein-9b", {
      multipart: { body: multipart.body, contentType: multipart.headers.get("content-type") }
    });
    if (typeof result?.image !== "string" || !result.image) {
      console.error("FLUX.2 edit returned no image", { keys: result && typeof result === "object" ? Object.keys(result).slice(0, 10) : [] });
      return json({ error: "نموذج FLUX.2 لم يُرجع صورة. جرّب وصف تعديل أبسط." }, 502);
    }
    return json({ image: result.image, mimeType: "image/jpeg", model: "@cf/black-forest-labs/flux-2-klein-9b" }, 200);
  } catch (error) {
    const message = String(error?.message || error || "Unknown error").replace(/[\\r\\n\\t]+/g, " ").slice(0, 240);
    console.error("FLUX.2 image edit failed:", { message });
    if (/quota|limit|neurons|billing|payment|exceeded|allocation|free allowance|daily free/i.test(message)) return json({ error: "انتهت أو اقتربت حصة Cloudflare المجانية. لم يتم تحويل الطلب إلى أي خدمة أخرى: " + message }, 429);
    return json({ error: "Cloudflare FLUX.2: " + message }, 502);
  }
}

async function generateImage(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "Origin not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(url.origin) });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const gate = await studioGate(env);
  if (gate) return gate;
  if (!env.AI || typeof env.AI.run !== "function") return json({ error: "Workers AI غير مربوط بالموقع." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "بيانات الطلب غير صحيحة." }, 400); }
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  // One image per request and a 1MP ceiling keep free-tier usage predictable.
  const numImages = 1;
  const width = Number.isInteger(body?.width) ? Math.max(256, Math.min(1024, body.width)) : 1024;
  const height = Number.isInteger(body?.height) ? Math.max(256, Math.min(1024, body.height)) : 1024;
  const guidance = Number.isFinite(body?.guidance) ? Math.max(1, Math.min(10, body.guidance)) : 4.5;
  if (prompt.length < 3) return json({ error: "اكتب وصفًا أوضح للصورة." }, 400);
  if (prompt.length > 1800) return json({ error: "الوصف طويل جدًا." }, 413);
  const quotaGate = await reserveStudioImageQuota(request, env);
  if (quotaGate) return quotaGate;
  try {
    const images = [];
    for (let index = 0; index < numImages; index++) {
      const form = new FormData();
      form.set("prompt", "Create exactly the scene described. Strict subject fidelity: include only the objects, people, animals, and environment explicitly requested by the user. Do not invent extra subjects, people, animals, buildings, text, logos, or unrelated elements. Respect the requested composition and keep the background simple unless described. " + prompt);
      form.set("width", String(width));
      form.set("height", String(height));
      form.set("guidance", String(guidance));
      const multipart = new Response(form);
      const result = await env.AI.run("@cf/black-forest-labs/flux-2-klein-9b", {
        multipart: { body: multipart.body, contentType: multipart.headers.get("content-type") }
      });
      if (typeof result?.image === "string" && result.image) images.push({ image: result.image, mimeType: "image/jpeg" });
    }
    if (!images.length) return json({ error: "Cloudflare FLUX.2 لم يُرجع صورة." }, 502);
    return json({ images, image: images[0].image, mimeType: "image/jpeg", model: "@cf/black-forest-labs/flux-2-klein-9b" }, 200);
  } catch (error) {
    const message = String(error?.message || error || "Unknown error").replace(/[\\r\\n\\t]+/g, " ").slice(0, 260);
    console.error("FLUX.2 image generation failed:", { message });
    if (/quota|limit|neurons|billing|payment|exceeded|allocation|free allowance|daily free/i.test(message)) return json({ error: "انتهت أو اقتربت حصة Cloudflare المجانية. لم يتم تحويل الطلب إلى أي خدمة أخرى: " + message }, 429);
    return json({ error: "Cloudflare FLUX.2: " + message }, 502);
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


const STUDIO_DAILY_IMAGE_LIMIT = 5;
const STUDIO_DAILY_IP_LIMIT = 3;
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

// Strongly consistent, atomic counters for image quotas and admin login attempts.
export class SecurityGuard {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid guard request." }, 400); }
    const action = body?.action;
    const ipHash = typeof body?.ipHash === "string" ? body.ipHash : "";
    if (!/^[a-f0-9]{24}$/.test(ipHash)) return json({ error: "Invalid visitor identifier." }, 400);

    const now = Date.now();
    const result = await this.ctx.storage.transaction(async txn => {
      if (action === "reserve-image") {
        const day = new Date(now).toISOString().slice(0, 10);
        const globalRecord = await txn.get("img:global") || { day, count: 0 };
        const visitorKey = "img:visitor:" + ipHash;
        const visitorRecord = await txn.get(visitorKey) || { day, count: 0 };
        const globalCount = globalRecord.day === day ? Number(globalRecord.count) || 0 : 0;
        const visitorCount = visitorRecord.day === day ? Number(visitorRecord.count) || 0 : 0;
        if (globalCount >= STUDIO_DAILY_IMAGE_LIMIT) return { allowed: false, reason: "global" };
        if (visitorCount >= STUDIO_DAILY_IP_LIMIT) return { allowed: false, reason: "visitor" };
        await txn.put("img:global", { day, count: globalCount + 1 });
        await txn.put(visitorKey, { day, count: visitorCount + 1, updatedAt: now });
        return { allowed: true };
      }

      const loginKey = "login:" + ipHash;
      if (action === "login-attempt") {
        let record = await txn.get(loginKey);
        if (record?.blockedUntil > now) {
          return { allowed: false, retryAfter: Math.ceil((record.blockedUntil - now) / 1000) };
        }
        if (!record || now - record.windowStart >= LOGIN_WINDOW_MS) {
          record = { count: 0, windowStart: now, blockedUntil: 0 };
        }
        if (record.count >= LOGIN_ATTEMPT_LIMIT) {
          record.blockedUntil = now + LOGIN_WINDOW_MS;
          await txn.put(loginKey, record);
          return { allowed: false, retryAfter: LOGIN_WINDOW_MS / 1000 };
        }
        record.count += 1;
        await txn.put(loginKey, record);
        return { allowed: true, remaining: LOGIN_ATTEMPT_LIMIT - record.count };
      }
      if (action === "login-failure") {
        const record = await txn.get(loginKey);
        if (record && record.count >= LOGIN_ATTEMPT_LIMIT) {
          record.blockedUntil = now + LOGIN_WINDOW_MS;
          await txn.put(loginKey, record);
        }
        return { ok: true };
      }
      if (action === "login-success") {
        await txn.delete(loginKey);
        return { ok: true };
      }
      return { error: "Unknown guard action." };
    });

    await this.ensureCleanupAlarm();
    return json(result, 200);
  }

  async ensureCleanupAlarm() {
    if (await this.ctx.storage.getAlarm() !== null) return;
    const now = new Date();
    const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) + 1000;
    await this.ctx.storage.setAlarm(nextMidnight);
  }

  async alarm() {
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const staleKeys = [];
    const imageEntries = await this.ctx.storage.list({ prefix: "img:", limit: 1000 });
    for (const [key, value] of imageEntries) {
      if (!value || value.day !== today) staleKeys.push(key);
    }
    const loginEntries = await this.ctx.storage.list({ prefix: "login:", limit: 1000 });
    for (const [key, value] of loginEntries) {
      if (!value || (now - value.windowStart >= LOGIN_WINDOW_MS && value.blockedUntil <= now)) staleKeys.push(key);
    }
    if (staleKeys.length) await this.ctx.storage.delete(staleKeys);
    const date = new Date(now);
    await this.ctx.storage.setAlarm(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) + 1000);
  }
}


// Visitor identifiers are SHA-256 hashes; raw IP addresses are never persisted.
async function hashRequestIp(request) {
  const rawIp = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawIp));
  return Array.from(new Uint8Array(digest).slice(0, 12), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function callSecurityGuard(env, payload) {
  if (!env.SECURITY_GUARD) throw new Error("SECURITY_GUARD binding is not configured.");
  const id = env.SECURITY_GUARD.idFromName("nexus-lido-security");
  const stub = env.SECURITY_GUARD.get(id);
  const response = await stub.fetch("https://security-guard.internal/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Security guard request failed.");
  return data;
}

async function reserveStudioImageQuota(request, env) {
  try {
    const ipHash = await hashRequestIp(request);
    const result = await callSecurityGuard(env, { action: "reserve-image", ipHash });
    if (!result.allowed) {
      return json({
        error: result.reason === "global"
          ? "وصل استوديو الصور إلى الحد اليومي الوقائي المجاني (5 صور). لم يتم إرسال طلب إضافي إلى أي محرك."
          : "وصل هذا الاتصال إلى الحد الوقائي اليومي (3 صور). حاول في اليوم التالي."
      }, 429);
    }
    return null;
  } catch (error) {
    console.error("Studio quota guard unavailable:", { name: error?.name || "Error" });
    return json({
      error: "تعذّر التحقق من حماية حصة الصور؛ أوقفت الطلب احتياطيًا حتى لا يحدث استهلاك غير محسوب."
    }, 503);
  }
}

async function chatGate(env) {
  const s = await readSettings(env);
  if (s.maintenance) return json({ error: "الموقع تحت الصيانة حاليًا. جرّب بعد قليل." }, 503);
  if (!s.featureChat) return json({ error: "المحادثة متوقفة مؤقتًا من لوحة الإدارة." }, 503);
  return null;
}

async function studioGate(env) {
  const s = await readSettings(env);
  if (s.maintenance) return json({ error: "الموقع تحت الصيانة حاليًا. جرّب بعد قليل." }, 503);
  if (!s.featureStudio) return json({ error: "استوديو الصور متوقف مؤقتًا من لوحة الإدارة." }, 503);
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
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Origin not allowed." }, 403);
  if (!env.ADMIN_TOKEN || String(env.ADMIN_TOKEN).length < 32) return json({ error: "أضف ADMIN_TOKEN كـ Cloudflare Secret بطول 32 حرفًا على الأقل." }, 503);
  if (!env.ADMIN_KV) return json({ error: "اربط KV namespace باسم ADMIN_KV لحفظ الإعدادات والإحصائيات." }, 503);
  if (!env.SECURITY_GUARD) return json({ error: "حماية تسجيل الدخول غير مهيأة؛ أوقفت الدخول احتياطيًا." }, 503);
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 2048) return json({ error: "بيانات الطلب كبيرة جدًا." }, 413);
  let b; try { b = await request.json(); } catch { return json({ error: "بيانات غير صحيحة." }, 400); }
  const suppliedToken = typeof b?.token === "string" ? b.token : "";
  if (suppliedToken.length > 512) return json({ error: "رمز الإدارة غير صحيح." }, 401);

  try {
    const ipHash = await hashRequestIp(request);
    const attempt = await callSecurityGuard(env, { action: "login-attempt", ipHash });
    if (!attempt.allowed) {
      return new Response(JSON.stringify({ error: "تم إيقاف محاولات الدخول مؤقتًا بعد محاولات متكررة. حاول بعد 15 دقيقة.", retryAfter: attempt.retryAfter || 900 }), {
        status: 429,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Retry-After": String(attempt.retryAfter || 900) }
      });
    }
    if (!safeEqual(suppliedToken, String(env.ADMIN_TOKEN))) {
      await callSecurityGuard(env, { action: "login-failure", ipHash });
      return json({ error: "رمز الإدارة غير صحيح." }, 401);
    }
    await callSecurityGuard(env, { action: "login-success", ipHash });
    return json({ ok: true });
  } catch (error) {
    console.error("Admin login protection unavailable:", { name: error?.name || "Error" });
    return json({ error: "تعذّر التحقق من حماية تسجيل الدخول؛ أوقفت الدخول احتياطيًا." }, 503);
  }
}
async function adminApi(request, env, path) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Origin not allowed." }, 403);
  if (!["GET", "PUT"].includes(request.method)) return json({ error: "Method not allowed." }, 405);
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
