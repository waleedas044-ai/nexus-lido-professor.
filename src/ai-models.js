const MODEL_CATALOG = [
  { id: "gemini-flash", name: "Gemini Flash Lite", provider: "Google Gemini", capabilities: ["chat", "vision", "streaming"], envKey: "GEMINI_API_KEY", modelEnv: "GEMINI_MODEL", defaultModel: "gemini-3.5-flash-lite" },
  { id: "workers-ai-llama", name: "Llama 3.2 3B", provider: "Cloudflare Workers AI", capabilities: ["chat"], binding: "AI", model: "@cf/meta/llama-3.2-3b-instruct" }
];

export function getAvailableModels(env) {
  return MODEL_CATALOG.filter(model => model.envKey
    ? typeof env[model.envKey] === "string" && env[model.envKey].length > 0
    : !!env[model.binding] && typeof env[model.binding].run === "function")
    .map(({ id, name, provider, capabilities, modelEnv, defaultModel, model }) => ({
      id, name, provider, capabilities,
      model: modelEnv ? (env[modelEnv] || defaultModel) : model
    }));
}

export function handleModels(request, env) {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);
  const models = getAvailableModels(env);
  return json({
    service: "NEXUS AI",
    version: 1,
    defaultModel: models.some(model => model.id === "gemini-flash") ? "gemini-flash" : (models[0]?.id || null),
    models
  }, 200);
}

function json(payload, status) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
}