# NEXORA — Intent Operating System

NEXORA is an intent-first workspace: describe the outcome you want, then turn it into a clear next step.

## Current foundation
- Responsive bilingual landing page (Arabic RTL / English LTR)
- Intent composer with a local interactive preview
- No payments or card collection
- No external AI credentials in the browser

## Run locally
Open `index.html` in a browser. This first foundation is intentionally static and does not require Node.js or npm.

## Roadmap
1. Establish the public product experience
2. Add secure account authentication on the server
3. Add task lifecycle and AI gateway behind a backend
4. Add owner/admin console with privacy-conscious security audit controls
5. Add persistence, tests, and deployment pipeline

## Security principles
Never place API keys or database credentials in frontend code. Admin access must be enforced server-side. Collect only necessary security telemetry, disclose it, restrict retention, and provide appropriate access controls.

Developed by Walid Ashraf.
