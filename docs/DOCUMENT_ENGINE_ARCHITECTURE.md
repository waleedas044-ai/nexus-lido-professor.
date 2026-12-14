# NEXUS DOCUMENT ENGINE — Hybrid Architecture

## Objective
Build a NEXUS-owned document workspace for teachers. Core file operations remain free and do not require paid per-file APIs. The first implementation is local-first: PDF bytes stay in the browser for merge, page extraction, and rotation.

## Hybrid execution model
1. Browser engine (default): file selection, PDF inspection, page operations, preview, and local exports.
2. NEXUS job service (heavy tasks): long-running OCR, large-scale reflow, batch book generation, and AI-assisted reconstruction. Add only with durable storage and resumable job state.
3. Storage boundary: do not persist user files by default. For explicit cloud jobs, use private R2 objects with random identifiers, short-lived access, ownership checks, retention/expiry, and deletion.
4. Job orchestration: use Durable Objects or a queue-backed coordinator for job state, progress, cancellation, retries, and idempotency. Never keep a long-running job only in a Worker request.
5. AI boundary: AI may propose rewritten content or layout structure, but must not silently replace source text. Keep source, transformed output, and a change report; require user review.

## Implemented foundation
- public/document-studio.html: Arabic PDF workspace.
- public/document-utils.js: tested page-range parser and byte formatter.
- Local operations: merge multiple PDFs, extract selected pages, create a new copy with selected pages removed, and rotate the first PDF by 90 degrees.
- Page deletion is non-destructive: the source file remains untouched, and the operation refuses to produce an empty PDF.
- No file upload to NEXUS servers in this milestone.
- test/document-utils.test.js: deterministic validation tests.

## Next milestones
### D1 — Reliable local core
Vendor and pin the PDF runtime locally after verifying license and bundle size. Add file integrity checks, encrypted-PDF messaging, cancellation, memory-aware thresholds, page reorder/delete/insert, split-by-range, and export settings.
### D2 — Document reconstruction
OCR for scanned PDFs; detect orientation and text regions; preserve tables, images, footnotes, headings, and reading order; Arabic RTL shaping, embedded fonts, math layout; visual comparison and text diff.
### D3 — Hybrid cloud jobs
Provision a private R2 bucket and Durable Object namespace. Add authenticated job create/status/cancel endpoints, upload controls, ownership checks, rate limits, automatic expiry, resumable chunks, and retry from the last completed chunk.
### D4 — Teacher publishing workflow
Book templates, cover and contents generation, page numbering, headers/footers, answer-key separation, PDF/DOCX export, print-quality and accessibility checks.

## Guarantees
- Do not claim unlimited file size or unlimited AI generation; device memory, runtime limits, and compute costs are real.
- No silent content loss: compare page counts and preserve the original.
- Never expose provider credentials in browser code.
- Do not upload files without explicit user action and a clear retention policy.
- Verify third-party dependency licenses before distribution; NEXUS orchestration and UI remain project-owned.
