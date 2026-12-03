# NEXUS LIDO PROFESSOR

NEXUS LIDO PROFESSOR is an Arabic-first web workspace developed by Walid Ashraf. The public site combines AI-assisted chat with image, document, code, and productivity interfaces.

## Public website
https://nexus-lido-professor.waleedas044.workers.dev/

## Main sections
- `/` — public home page
- `/chat.html` — AI-assisted conversation
- `/studio.html` — image studio
- `/files.html` — browser-based document workspace
- `/code.html` — code editing and AI assistance interface

## Deployment
The project is configured for Cloudflare Workers with static assets served from `public/`. The Worker entry point is `src/worker.js`; deployment settings are in `wrangler.jsonc`.

Before deploying:
1. Install a supported Node.js release and project dependencies if the repository defines them.
2. Confirm that the Cloudflare Worker service is named `nexus-lido-professor`.
3. Configure `GEMINI_API_KEY` as a Worker secret in Cloudflare. Never commit the secret or place it in browser JavaScript.
4. Review the current Cloudflare AI binding and image-provider configuration in the dashboard.
5. Run the project's available checks, then deploy with Wrangler from the project directory.

## Privacy and safety
- Browser-delivered HTML, CSS, and JavaScript are public and can be inspected. Do not put secrets in them.
- The file workspace processes supported content in the browser; content is sent for AI assistance only when the visitor chooses to submit it. Avoid sending sensitive documents.
- The code workspace does not automatically read or modify files on a visitor's device.
- AI output can be inaccurate and should be verified.
- Availability and usage limits depend on the configured providers.

## Search engine information
See [llms.txt](https://nexus-lido-professor.waleedas044.workers.dev/llms.txt), [robots.txt](https://nexus-lido-professor.waleedas044.workers.dev/robots.txt), and [sitemap.xml](https://nexus-lido-professor.waleedas044.workers.dev/sitemap.xml).

Developed by Walid Ashraf.
