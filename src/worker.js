export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/intent") {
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
      if (goal.length > 1800) {
        return json({ error: "Your goal is too long. Keep it under 1800 characters." }, 413);
      }

      const prompt = [
        "You are NEXORA, a helpful goal-planning assistant.",
        "Respond in " + language + ".",
        "Help the user turn their stated goal into a realistic, safe, practical plan.",
        "Return concise plain text with: a one-sentence understanding of the goal, 3 numbered actionable steps, and one small first action they can do today.",
        "Ask at most one clarifying question only if the goal is too unclear to plan.",
        "Do not claim to have completed actions or accessed external accounts.",
        "Respect safety, privacy, age-appropriate guidance, and avoid requesting secrets or sensitive personal data.",
        "User's goal: " + goal
      ].join("\n");

      try {
        const model = env.GEMINI_MODEL || "gemini-3.8-flash";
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
                maxOutputTokens: 900
              }
            })
          }
        );

        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          // Keep diagnostics in Cloudflare logs only; never log the API key.
          console.error(
            "Gemini API error:",
            upstream.status,
            typeof data?.error?.message === "string" ? data.error.message.slice(0, 500) : "No error message"
          );

          const message = upstream.status === 429
            ? "Gemini usage limit reached. Check your Google AI Studio quota and try again later."
            : upstream.status === 401 || upstream.status === 403
              ? "Gemini rejected the API key or its access. Check the key and project in Google AI Studio."
              : "Gemini could not answer. Check the Cloudflare logs for the Google API error.";
          return json({ error: message }, 502);
        }

        const answer = data?.candidates
          ?.flatMap(candidate => Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [])
          ?.filter(part => typeof part.text === "string")
          ?.map(part => part.text)
          .join("\n")
          .trim();

        if (!answer) {
          console.error("Gemini returned no text. Finish reason:", data?.candidates?.[0]?.finishReason || "unknown");
          return json({ error: "Gemini returned an empty answer. Please try again." }, 502);
        }
        return json({ answer }, 200);
      } catch (error) {
        console.error("Gemini request failed:", error?.name || "Error");
        return json({ error: "Could not reach Gemini. Please try again shortly." }, 502);
      }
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
