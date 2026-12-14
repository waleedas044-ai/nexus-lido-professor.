# NEXUS AI platform roadmap

## Product goal
Evolve NEXUS LIDO PROFESSOR into a real multi-capability AI workspace. Provider calls stay server-side; browser code never receives provider credentials.

## Architecture
- **Experience layer:** Arabic-first chat, model picker, conversation history, file-aware prompts, and capability-specific workspaces.
- **AI gateway (Cloudflare Worker):** request validation, origin checks, rate limits, model allowlist, provider adapters, streaming normalization, usage accounting, and safe error mapping.
- **Providers:** Google Gemini as the first production chat/vision provider; Cloudflare Workers AI as an optional text fallback. Additional providers are added only through server-side secrets and explicit adapters.
- **Persistence:** authenticated conversation storage in the existing API/D1 service; local-only history remains a fallback for guests.
- **Capabilities:** web research with citations, document understanding, coding assistance, image workflows, and bounded task agents.

## Delivery sequence
1. **Core discovery (this change):** expose a server-side model catalog that reports only configured providers and their supported capabilities. No secret values are returned.
2. **Model routing:** accept an allowlisted model ID, route to the matching adapter, and normalize provider errors and streaming events.
3. **Chat quality:** conversation-aware message arrays, token budgets, cancellation, and persistent authenticated history.
4. **Research and files:** provider-backed web search with source citations; bounded PDF/image/text ingestion and clear privacy notices.
5. **Agent workflows:** explicit user-approved tools, task plans, progress, and confirmation before external side effects.
6. **Production hardening:** per-user quotas, abuse controls, observability without prompt logging, provider health checks, and deployment verification.

## Current implementation boundary
The first step adds GET /api/ai/models. It reports Gemini only when GEMINI_API_KEY exists and Cloudflare Workers AI only when the AI binding is available. It does not claim that model switching, web browsing, or autonomous actions are implemented yet.