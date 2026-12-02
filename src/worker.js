export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/chat/stream") return streamChat(request, env, url);
    if (url.pathname === "/api/image/edit") return editImage(request, env, url);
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

      const quota = await enforceDailyQuota(env, request, "chat");
      if (quota) return quota;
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
  const quota = await enforceDailyQuota(env, request, "chat");
  if (quota) return quota;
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
  if (!env.FAL_KEY) {
    return json({ error: "مفتاح fal.ai غير مضاف. أضف FAL_KEY في Cloudflare Secrets ثم أعد النشر." }, 503);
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

  const quota = await enforceDailyQuota(env, request, "image");
  if (quota) return quota;

  const editPrompt = [
    "Edit the supplied source image directly. Return a finished edited image, not text, instructions, or a description.",
    "Preserve the subject's identity, recognizable facial features, pose, and all unrequested details. Change only what the user asks.",
    "Apply this edit faithfully and keep the image coherent and high quality:",
    prompt
  ].join("\n");

  try {
    const inputImage = "data:" + mimeType + ";base64," + data;
    const upstream = await fetch("https://fal.run/google/nano-banana-2.1/edit", {
      method: "POST",
      headers: {
        "Authorization": "Key " + env.FAL_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: editPrompt,
        image_urls: [inputImage],
        resolution: "1K",
        output_format: "png",
        num_images: 1,
        aspect_ratio: "auto"
      })
    });

    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const detail = typeof result?.detail === "string" ? result.detail : "";
      console.error("fal image edit error:", { status: upstream.status, detail: detail.slice(0, 250) });
      if (upstream.status === 401 || upstream.status === 403) {
        return json({ error: "fal.ai رفض المفتاح. تأكد من صحة FAL_KEY وصلاحية API." }, 502);
      }
      if (upstream.status === 429) {
        return json({ error: "طلبات fal.ai كثيرة أو الرصيد غير كافٍ. راجع رصيدك وحاول لاحقًا." }, 429);
      }
      return json({ error: "fal.ai لم يتمكن من تعديل الصورة الآن. جرّب مرة أخرى بعد قليل." }, 502);
    }

    const outputUrl = result?.images?.[0]?.url;
    if (typeof outputUrl !== "string" || !outputUrl.startsWith("https://")) {
      console.error("fal image edit returned no image URL");
      return json({ error: "fal.ai رجّع استجابة بدون صورة." }, 502);
    }

    const imageResponse = await fetch(outputUrl);
    if (!imageResponse.ok) return json({ error: "تم إنشاء الصورة لكن تعذّر استلامها. حاول مرة أخرى." }, 502);
    const outputBytes = new Uint8Array(await imageResponse.arrayBuffer());
    if (!outputBytes.length || outputBytes.length > 8 * 1024 * 1024) {
      return json({ error: "الصورة الناتجة كبيرة جدًا لإرسالها إلى الموقع." }, 502);
    }

    return json({
      image: bytesToBase64(outputBytes),
      mimeType: imageResponse.headers.get("content-type")?.split(";")[0] || "image/png",
      model: "google/nano-banana-2.1/edit"
    }, 200);
  } catch (error) {
    console.error("fal image edit failed:", { name: error?.name || "Error" });
    return json({ error: "تعذّر الاتصال بخدمة fal.ai. حاول مرة أخرى." }, 502);
  }
}

async function generateImage(request, env, url) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "Origin not allowed." }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(url.origin) });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const gate = await chatGate(env);
  if (gate) return gate;
  if (!env.FAL_KEY) return json({ error: "مفتاح fal.ai غير مضاف في Cloudflare Secrets." }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "بيانات الطلب غير صحيحة." }, 400); }
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const ratios = ["auto","21:9","16:9","3:2","4:3","5:4","1:1","4:5","3:4","2:3","9:16","4:1","1:4","8:1","1:8"];
  const ratio = ratios.includes(body?.aspectRatio) ? body.aspectRatio : "16:9";
  if (prompt.length < 3) return json({ error: "اكتب وصفًا أوضح للصورة (3 أحرف على الأقل)." }, 400);
  if (prompt.length > 3000) return json({ error: "الوصف طويل جدًا؛ اختصره إلى 3000 حرف." }, 413);
  const quota = await enforceDailyQuota(env, request, "image");
  if (quota) return quota;
  try {
    const upstream = await fetch("https://fal.run/google/nano-banana-2.1", {
      method: "POST",
      headers: { "Authorization": "Key " + env.FAL_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, aspect_ratio: ratio, resolution: "1K", output_format: "png", num_images: 1, thinking_level: "minimal" })
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const detail = typeof result?.detail === "string" ? result.detail : "";
      console.error("fal image generation error:", { status: upstream.status, detail: detail.slice(0, 250) });
      if (upstream.status === 401 || upstream.status === 403) return json({ error: "fal.ai رفض المفتاح. راجع إعداد FAL_KEY." }, 502);
      if (upstream.status === 429) return json({ error: "طلبات كثيرة أو رصيد fal.ai غير كافٍ. حاول لاحقًا." }, 429);
      return json({ error: "خدمة إنشاء الصور لم تتمكن من تنفيذ الطلب الآن." }, 502);
    }
    const outputUrl = result?.images?.[0]?.url;
    if (typeof outputUrl !== "string" || !outputUrl.startsWith("https://")) return json({ error: "الخدمة لم تُرجع رابط صورة صالحًا." }, 502);
    const imageResponse = await fetch(outputUrl);
    if (!imageResponse.ok) return json({ error: "تم إنشاء الصورة لكن تعذّر استلامها." }, 502);
    const bytes = new Uint8Array(await imageResponse.arrayBuffer());
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) return json({ error: "الصورة الناتجة أكبر من الحد المسموح." }, 502);
    return json({ image: bytesToBase64(bytes), mimeType: imageResponse.headers.get("content-type")?.split(";")[0] || "image/png", model: "google/nano-banana-2.1" }, 200);
  } catch (error) {
    console.error("fal image generation failed:", { name: error?.name || "Error" });
    return json({ error: "تعذّر الاتصال بخدمة إنشاء الصور." }, 502);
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

async function enforceDailyQuota(env, request, service) {
  // Fail closed: never spend paid AI credits if persistent quota storage is missing.
  if (!env.ADMIN_KV) {
    return json({ error: "الحماية اليومية غير مفعّلة بعد. اربط KV باسم ADMIN_KV في إعدادات Cloudflare قبل استخدام الذكاء الاصطناعي." }, 503);
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const day = new Date().toISOString().slice(0, 10);
  const isImage = service === "image";
  const perUserLimit = readPositiveLimit(isImage ? env.IMAGE_DAILY_LIMIT : env.CHAT_DAILY_LIMIT, isImage ? 2 : 30);
  const globalLimit = readPositiveLimit(isImage ? env.IMAGE_GLOBAL_DAILY_LIMIT : env.CHAT_GLOBAL_DAILY_LIMIT, isImage ? 40 : 3000);
  const userKey = "quota:" + service + ":" + day + ":" + fingerprint;
  const globalKey = "quota:global:" + service + ":" + day;

  try {
    const [userCount, globalCount] = await Promise.all([
      env.ADMIN_KV.get(userKey),
      env.ADMIN_KV.get(globalKey)
    ]);
    const usedByUser = Number(userCount || 0);
    const usedGlobally = Number(globalCount || 0);
    if (usedByUser >= perUserLimit) {
      return json({
        error: isImage
          ? "وصلت للحد المجاني اليومي لتعديل الصور (صورتان يوميًا لكل مستخدم). جرّب بعد تجدد الحصة."
          : "وصلت للحد المجاني اليومي للمحادثات (30 رسالة يوميًا لكل مستخدم). جرّب غدًا.",
        quota: { service, limit: perUserLimit, remaining: 0, resets: "00:00 UTC" }
      }, 429);
    }
    if (usedGlobally >= globalLimit) {
      return json({
        error: "الحصة المجانية اليومية للموقع اكتملت مؤقتًا. ارجع بعد تجدد الحصة اليومية.",
        quota: { service, globalLimit, exhausted: true, resets: "00:00 UTC" }
      }, 429);
    }

    // KV is eventually consistent, so this is a practical abuse guard, not a strict
    // financial spending cap. Cloudflare rate limiting / provider budget controls
    // should be added for hard protection against simultaneous requests.
    const ttl = 30 * 60 * 60;
    await Promise.all([
      env.ADMIN_KV.put(userKey, String(usedByUser + 1), { expirationTtl: ttl }),
      env.ADMIN_KV.put(globalKey, String(usedGlobally + 1), { expirationTtl: ttl })
    ]);
    return null;
  } catch (error) {
    console.error("Daily quota storage error:", { service, name: error?.name || "Error" });
    return json({ error: "تعذّر التحقق من الحصة المجانية الآن. لم يتم إرسال الطلب حتى لا نستهلك رصيد الموقع دون حماية." }, 503);
  }
}

function readPositiveLimit(value, fallback) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? Math.min(number, 1000000) : fallback;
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
