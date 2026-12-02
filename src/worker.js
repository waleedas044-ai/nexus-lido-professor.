export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/intent") {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: corsHeaders(request),
        });
      }

      if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405, request);
      }

      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) {
        return json({ error: "Origin not allowed." }, 403, request);
      }

      if (!env.GEMINI_API_KEY) {
        return json({ error: "Gemini is not configured yet. Add GEMINI_API_KEY as a Cloudflare secret." }, 503, request);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Please send valid JSON." }, 400, request);
      }

      const goal = typeof body?.goal === "string" ? body.goal.trim() : "";
      const language = body?.language === "en" ? "English" : "Arabic (Egyptian Arabic)";
      if (!goal) return json({ error: "Write your goal first." }, 400, request);
      if (goal.length > 1800) return json({ error: "Your goal is too long. Keep it under 1800 characters." }, 413, request);

      const prompt = [
        "You are NEXORA, a helpful goal-planning assistant.",
        "Respond in " + language + ".",
        "Help the user turn their stated goal into a realistic, safe, practical plan.",
        "Return concise, useful plain text with: a one-sentence understanding of the goal, 3 numbered actionable steps, and one small first action they can do today.",
        "Ask at most one clarifying question only if the goal is too unclear to plan.",
        "Do not claim to have completed actions or accessed external accounts.",
        "Respect safety, privacy, age-appropriate guidance, and avoid requesting secrets or sensitive personal data.",
        "User's goal: " + goal
      ].join("\n");

      try {
        const upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            model: "gemini-3.8-flash",
            input: prompt,
            temperature: 0.65,
            max_output_tokens: 900
          })
        });

        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          console.error("Gemini API error status:", upstream.status);
          return json({ error: "Gemini could not answer right now. Check the API key, model access, and quota in Cloudflare/Google AI Studio." }, 502, request);
        }

        const answer = data?.steps
          ?.filter(step => step.type === "model_output")
          ?.flatMap(step => Array.isArray(step.content) ? step.content : [])
          ?.filter(part => part.type === "text" && typeof part.text === "string")
          ?.map(part => part.text)
          .join("\\n")
          .trim();

        if (!answer) return json({ error: "Gemini returned an empty answer. Please try again." }, 502, request);
        return json({ answer }, 200, request);
      } catch (error) {
        console.error("Gemini request failed:", error?.name || "Error");
        return json({ error: "Could not reach Gemini. Please try again shortly." }, 502, request);
      }
    }

    return env.ASSETS.fetch(request);
  }
};

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const headers = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
  if (origin) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(payload, status, request) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request)
    }
  });
}
