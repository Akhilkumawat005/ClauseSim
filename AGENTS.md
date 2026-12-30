# ClauseSim Agent Instructions

## Verified Commands (Node.js v24+)
- `npm test` — Runs unit, AST-limit, and HTTP security tests (`server/src/engine.test.ts`).
- `npm run test:e2e` — Runs zero-dependency headless Chrome/Edge CDP smoke test (`server/src/e2e.smoke.ts`).
- `npm start` — Starts the ClauseSim HTTP server & UI on `http://127.0.0.1:3005`.

## Hard Engineering & Security Constraints
1. **Zero External npm Dependencies:** Use only Node.js v24 built-ins (`node:http`, `node:crypto`, `node:test`, `node:module` `stripTypeScriptTypes`) and native browser Web APIs.
2. **Deterministic Rule Engine (`server/src/engine.ts`):** All contract conditions/formulas execute via the typed `ExprNode` AST interpreter. Never use `eval()`, `Function()`, or raw JS expression execution. Preserve `MAX_AST_DEPTH = 32`, `MAX_RULES = 200`, `MAX_VARIABLES = 50`, and `MAX_SWEEP_STATES = 10_000`.
3. **Strict CSP & Safe DOM (`client/src/dom.ts`):** Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, or inline HTML `style="..."` attributes. Construct elements via `el()` / `svgEl()` (`createElement`/`createElementNS` + `textContent`).
4. **HTTP Boundaries (`server/src/index.ts`):** Preserve `HOST=127.0.0.1` default, `100 KB` `POST` cap (`413`), `Content-Type: application/json` (`415`), same-origin `Origin` checks (`403`), prototype-pollution key stripping, per-IP rate limiting (`429`), and safe logging (method, route, status, duration only).
5. **Privacy:** Never persist custom contract text in `localStorage` or URL hashes, and never expose `GEMINI_API_KEY` to clients (`GET /api/health` exposes only `cloudLlmEnabled: boolean`).

## Authoritative Files
- Schema, Statutes & PII Scrubber: [shared/schema.ts](shared/schema.ts), [shared/statutes.ts](shared/statutes.ts), [shared/redact.ts](shared/redact.ts)
- API Contract: [contracts/openapi.json](contracts/openapi.json)
- Engine, Compiler & Server: [server/src/engine.ts](server/src/engine.ts), [server/src/compiler.ts](server/src/compiler.ts), [server/src/index.ts](server/src/index.ts)
- Product, Design, Voice & Decisions: [docs/prd.md](docs/prd.md), [DESIGN.md](DESIGN.md), [VOICE.md](VOICE.md), [docs/adr/001-deterministic-ast-engine.md](docs/adr/001-deterministic-ast-engine.md)
- Traceability & Handover: [feature_list.json](feature_list.json), [progress.md](progress.md)
