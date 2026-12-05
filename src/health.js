export function handleHealth(request, env) {
  if (request.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }

  const checks = {
    staticAssets: !!env.ASSETS && typeof env.ASSETS.fetch === "function",
    adminStorage: !!env.ADMIN_KV && typeof env.ADMIN_KV.get === "function",
    chatProviderConfigured: typeof env.GEMINI_API_KEY === "string" && env.GEMINI_API_KEY.length > 0,
    imageAIConfigured: !!env.AI && typeof env.AI.run === "function"
  };
  const ready = checks.staticAssets && checks.adminStorage && checks.chatProviderConfigured;

  return json({
    status: ready ? "ok" : "degraded",
    service: "NEXUS LIDO PROFESSOR",
    checks,
    checkedAt: new Date().toISOString()
  }, ready ? 200 : 503);
}

function json(payload, status) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer"
    }
  });
}
