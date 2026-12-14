# Security & Privacy Policy

## Threat Model & Built-In Defenses

ClauseSim processes untrusted legal/policy text and user-submitted AST expressions locally on Node.js v24. It enforces defense-in-depth at every boundary:

1. **No Arbitrary Code Execution (`eval`-free AST):**
   - Guard conditions and financial formulas execute inside a strict typed `ExprNode` interpreter (`server/src/engine.ts`) capped at `MAX_AST_DEPTH = 32`, `MAX_RULES = 200`, `MAX_VARIABLES = 50`, and `MAX_SWEEP_STATES = 10,000`.
   - Arithmetic operations enforce `Number.isFinite()` checks and division-by-zero guards.
2. **XSS & Strict Content Security Policy:**
   - All frontend rendering uses `document.createElement` / `document.createElementNS` and `textContent` (`client/src/dom.ts`) with **zero `innerHTML`** across the client codebase.
   - Server responses enforce `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
3. **Localhost CSRF & Request Hardening:**
   - Server binds to `127.0.0.1` by default (`process.env.HOST || '127.0.0.1'`).
   - All `POST` routes require `Content-Type: application/json`, enforce same-origin `Origin` validation (returning `403` on cross-origin browser requests), strip `__proto__`, `constructor`, and `prototype` keys during JSON parsing, cap bodies at `100 KB` (`413`), and apply per-IP rate limiting (`20 req/min` on `/api/compile`, `120 req/min` on other `POST` routes, returning `429`).
   - Socket timeouts (`headersTimeout = 10s`, `requestTimeout = 15s`, `keepAliveTimeout = 5s`) protect against slowloris connections, and `400`/`500` responses never leak stack traces or filesystem paths.
4. **Decompression Bomb & File Limits:**
   - Client-side PDF extraction (`client/src/pdfExtractor.ts`) caps extracted text at `100 KB` and aborts `DecompressionStream('deflate')` streams above `1 MB` (`1,048,576` bytes).
   - Outbound optional Gemini API calls (`server/src/compiler.ts`) enforce `AbortSignal.timeout(15_000)`.

## Privacy Rules

- **Offline by Default:** Deterministic compilation, AST evaluation, 2D sweeps, and Goal-Seek run 100% locally with zero network calls.
- **Explicit Cloud LLM Opt-In & Client PII Scrubbing:** Text is only sent to the Gemini API when you explicitly select Gemini 4 Hydrogen mode; use the built-in **Redact PII** control in the Compile modal before submitting sensitive documents.
- **No Secret Leakage:** `GET /api/health` exposes only a boolean `cloudLlmEnabled` flag; `GEMINI_API_KEY` is never exposed to clients or written to server logs.
- **Zero Custom Text Persistence:** Custom pasted contracts are never saved to `localStorage` or serialized into URL hash permalinks.

## Non-Legal-Advice Notice

ClauseSim is a deterministic simulation and educational pre-negotiation tool. It does **not** provide legal advice or establish an attorney-client relationship.

## Reporting a Vulnerability

Please report security vulnerabilities privately via **GitHub Security Advisories** ("Report a vulnerability" in the repository's Security tab) rather than opening a public issue.
