export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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

      const prompt = [
        "You are The Professor Lido, a thoughtful, capable, natural conversational AI assistant.",
        "Respond in " + language + " and match the user's tone naturally without being rude or overly formal.",
        "Understand the full conversation context supplied by the user. Be fluent, clear, nuanced, and helpful; answer the actual question rather than forcing every reply into a plan.",
        "Support brainstorming, explanations, writing, coding help, project planning, analysis, and creative collaboration. Ask a concise clarifying question only when it materially improves the answer.",
        "Use structured steps only when they genuinely help. Do not pretend to browse, edit files, execute code, modify images, or access accounts unless a connected tool actually did so.",
        "Respect safety, privacy, age-appropriate guidance, and avoid requesting passwords, API keys, or other secrets.",
        "Conversation context and latest user message: " + goal
      ].join("\n");

      const primaryModel = env.GEMINI_MODEL || "gemini-3.8-flash";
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
                  maxOutputTokens: 1400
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
