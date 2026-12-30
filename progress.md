# ClauseSim Engineering Progress & Handover

## Classification
- **Mode:** Brownfield (Tier 2 — Production MVP / Professional Tool)
- **Runtime:** Node.js v24+ native TypeScript (`stripTypeScriptTypes`), zero external npm dependencies
- **Database / Multi-Tenant Auth:** NOT APPLICABLE (stateless local-first rule engine; custom contracts bounded in-memory with `MAX_CUSTOM_CONTRACTS = 25` FIFO eviction and no persistent user storage)

## Verified Gates (2026-12-30)
- **Unit, Security, PII & OpenAPI Parity Suite (`npm test`):** `VERIFIED` — **20/20 passed, 0 failed**.
- **Client/Shared TS Stripping & Safe-DOM Gate:** `VERIFIED` — **7/7** modules (`shared/schema.ts`, `shared/statutes.ts`, `shared/redact.ts`, `client/src/dom.ts`, `client/src/pdfExtractor.ts`, `client/src/graph.ts`, `client/src/app.ts`) + `server/src/e2e.smoke.ts` syntax-checked (`SYNTAX OK`).
- **Live Module Serving Check:** `GET /shared/redact.ts` → `200`, `application/javascript; charset=utf-8`, exports `redactPiiText`.
- **Headless Browser E2E (`server/src/e2e.smoke.ts`):** `BLOCKED` inside restricted sandbox (`SKIPPED: Headless browser CDP endpoint did not start within timeout`).
- **Live Cloud Deployment (`Dockerfile`, `render.yaml`):** `BLOCKED` (awaiting owner GitHub push and Render Blueprint apply).

## Hardening & Completeness Pass Summary
1. **`client/src/app.ts` (`handleFile`):** Fixed a UX bug where dropping a file that emitted a warning/error triggered `this.renderModal()`, wiping the user's loaded `textArea.value` and `titleInput.value` back to defaults. Now updates `#compile-pii-notice` inline.
2. **`server/src/index.ts`:** Wrapped `new URL(...)` in `try/catch` returning `400` on malformed request URLs or `Host` headers (unit-tested). Previously added `sanitizeLogPath()` and wired `ServerOptions` rate-limit overrides.
3. **`shared/statutes.ts`:** Corrected comment on coverage cliff cap (`20%` → `10%`) to match `item.amount * 0.1`.
4. **`shared/redact.ts`:** Extracted single-source PII scrubber; matched 13–19 digit cards before 12-digit Aadhaar with a non-backtracking regex so 16-digit cards cannot leak trailing 4 digits.
5. **`server/src/compiler.ts`:** Added `parseUntrustedJson()`, `MAX_STATES = 100`, `MAX_TRANSITIONS = 300`, finite literal/position/bound checks, enum validation, and sanitized Gemini fallback warnings.
6. **`server/src/engine.ts`:** Fixed per-rule `isRuleDeadlocked` status check in `evaluateTimeline()`.
7. **`contracts/openapi.json`:** Added canonical OpenAPI 3.1.0 spec for all 11 HTTP routes with an automated live parity test in `server/src/engine.test.ts`.
8. **`server/src/e2e.smoke.ts`:** Expanded CDP assertions to cover Blast Radius (`.blast-strip` + `Escape`), Compare modal (`#btn-compare-mode`), and local PII redaction (`#btn-redact-pii`).
9. **Tier 2 Continuity Docs:** Added [docs/prd.md](docs/prd.md), [DESIGN.md](DESIGN.md), [VOICE.md](VOICE.md), updated [AGENTS.md](AGENTS.md), [README.md](README.md), and [feature_list.json](feature_list.json).
10. **CI & Probes:** Expanded [.github/workflows/ci.yml](.github/workflows/ci.yml) safe-DOM gate to reject `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(`, `new Function(`, and inline HTML `style="..."`; pointed [Dockerfile](Dockerfile) to `/healthz` and [render.yaml](render.yaml) to `/readyz`.

## Owner Handover Steps
1. Run `npm run test:e2e` in local PowerShell with Chrome/Edge installed, and visually inspect Print Brief (`REQ-04`) output.
2. Commit and push to GitHub (`git add . && git commit -m "feat: Tier 2 hardening, OpenAPI parity, and project docs" && git push -u origin main`).
3. Apply `render.yaml` on Render and verify `GET /healthz`, `GET /readyz`, and `GET /api/health` on the live URL.
4. Update `REQ-04`, `REQ-07`, `REQ-11`, `REQ-14`, and `REQ-15` in `feature_list.json` to `VERIFIED` once verified outside the sandbox.
