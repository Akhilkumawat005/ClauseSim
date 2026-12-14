# ClauseSim — Executable Contract & Policy Simulator

**ClauseSim** compiles legal agreements and policy documents into an **interactive, deterministic finite state machine (FSM) and typed rule AST**. Instead of static text summaries, users manipulate live *"What-If"* sliders to watch governing clauses light up, inspect exact itemized formulas, and expose cross-clause contradictions, temporal deadlocks, and predatory penalty cliffs.

> **Disclaimer:** ClauseSim is a deterministic simulation tool for educational and pre-negotiation analysis only. It does **not** constitute legal advice.

---

## Core Architecture

- **Zero External npm Dependencies:** Runs directly on **Node.js v24+** using native TypeScript execution (`node:http`, `node:test`, `node:module` `stripTypeScriptTypes`) and browser Web APIs.
- **Typed Expression AST (`shared/schema.ts`):** Every guard condition and financial formula is represented as a strict `ExprNode` tree (`literal`, `var`, `unary`, `binary`, `if`) — never `eval()`.
- **Deterministic Backend Engine (`server/src/engine.ts`):** Evaluates clauses, traverses the FSM, verifies citation offsets, runs bounded model checking (`<= 10,000` states), sweeps 2D penalty grids, simulates multi-step cure timelines, and solves Goal-Seek safe paths.
- **Dual-Mode Compiler (`server/src/compiler.ts`):** Built-in zero-key deterministic legal AST parser with optional **Gemini 4 Hydrogen** structured extraction (`GEMINI_API_KEY`).
- **CSP-Hardened Workbench UI (`client/`):** Safe DOM builder (`createElement` / `createElementNS` + `textContent`, zero `innerHTML`) with interactive pan/zoom/drag state graph, 2D SVG heatmap, timeline bar, redline diffing, and print-ready brief.

---

## 12 Implemented Features

1. **Live Redline & Counter-Proposal Diff:** Predefined Fair Counter-Proposal presets on trap clauses + one-click **Generate Redline Email** citing exact clause IDs, dollar savings, and resolved anomalies.
2. **Print-Ready Legal Risk Brief:** Dedicated `@media print` brief embedding contract metadata, disclaimer, inline SVG state graph, itemized `resolvedEquation` ledger, redlines, and anomaly witness scenarios.
3. **2D Penalty Cliff Heatmap:** Bounded `12x12` parameter sweep (`POST /api/sweep2d`) with **1D Curve | 2D Heatmap** toggle, hover tooltips, cliff highlights, and click-to-jump-to-state.
4. **Multi-Step Timeline & Cure-Window Mode:** Ordered timeline evaluation (`evaluateTimeline`) with daily compounding penalties and temporal deadlock detection (e.g., cure window shorter than certified-mail delivery lead time).
5. **Clause Blast-Radius Highlighting:** Clicking any node or clause highlights upstream input variables and downstream impacted states/edges/clauses while dimming unrelated elements.
6. **Strict Citation Grounding with Offsets:** Post-compile verifier confirming `sourceText.slice(start, end) === sourceQuote` and numeric AST literal grounding, flagging mismatches with an **Ungrounded Citation** warning badge.
7. **Jurisdiction & Statutory Override Layer (`shared/statutes.ts`):** Static legal overlays for `None (Contract Only)`, `California`, `New York`, `EU Consumer`, and `Indian Contract Act (1872)` showing **Contractual** vs. **Enforceable Exposure** side-by-side.
8. **Goal-Seek "Safe Path Finder":** Minimum normalized L1-distance solver (`POST /api/goalseek`) finding the smallest slider adjustments that keep exposure within a user-specified cap.
9. **Side-by-Side Contract Comparison:** **Compare Mode** modal evaluating two agreements simultaneously against shared What-If sliders.
10. **Client-Side File Drop (`.txt`, `.md`, `.pdf`):** Zero-dependency drag-and-drop file extraction with a `100 KB` text cap and `1 MB` PDF decompression bomb limit.
11. **Zero-Dependency CDP E2E Smoke Suite (`server/src/e2e.smoke.ts`):** Native Node.js v24 WebSocket + Chrome DevTools Protocol test against headless Chrome/Edge.
12. **Hardened Security & Privacy Controls:** Strict CSP (`style-src 'self'`, `script-src 'self'`), same-origin POST validation (`403`), `application/json` enforcement (`415`), prototype-pollution key stripping, per-IP rate limiting (`429`), `100 KB` body cap (`413`), client-side PII redaction, and safe telemetry.

---

## Built-In Contracts

| ID | Contract | Key Edge Cases Demonstrated |
|---|---|---|
| `residential-lease` | Apex Urban Lofts Residential Lease | Clause 4.2 (2-month break fee) + Clause 11.8 (`<60d` notice holdover & deposit forfeiture contradicting Clause 9.1) + SCRA/relocation shields |
| `freelance-msa` | Nexus Agency Freelance MSA | Clause 8.4 (unpaid IP assignment) + Clause 12.2 (forced-work deadlock & 5d cure vs. 7d mail lead time) |
| `saas-enterprise` | CloudScale AI Enterprise SaaS Terms | Clause 5.2 (90d auto-renewal + 22% uplift) + Clause 9.3 (SLA credit void) + Clause 14.1 (7d purge vs. 30d export deadlock) |
| `insurance-policy` | ShieldGuard Auto & Renters Policy #SG-884 | Clause 4.1 (14d interstate move coverage void) + Clause 7.9 (gig/rideshare app exclusion) |

---

## API Endpoints

- `GET /api/health` — Engine status and boolean `cloudLlmEnabled` flag
- `GET /api/statutes` — Supported jurisdictions and statutory override rules
- `GET /api/contracts` & `GET /api/contracts/:id` — Built-in & compiled contracts with static analysis
- `POST /api/evaluate` — Deterministic evaluation with optional `jurisdiction` and `activeRedlineIds`
- `POST /api/analyze` — Bounded model-checker anomaly scan
- `POST /api/sweep2d` — Bounded 2D parameter grid sweep
- `POST /api/goalseek` — Minimum-change Safe Path Finder
- `POST /api/compile` — Compile raw legal text (`heuristic` offline or optional `gemini`)

---

## Running Locally (Node.js v24+)

```bash
# 1. Run unit & security test suite
npm test

# 2. Run headless Chrome/Edge CDP E2E smoke suite
npm run test:e2e

# 3. Start ClauseSim server & UI (binds to 127.0.0.1:3005)
npm start
```

Open **http://127.0.0.1:3005** in your browser. See [SECURITY.md](SECURITY.md) for threat model details and [.env.example](.env.example) for optional environment variables.

## Deploying Live

ClauseSim includes a zero-dependency [Dockerfile](Dockerfile) (`node:24-alpine`) and works on any Node.js v24+ host (Render, Railway, Fly.io, Cloud Run, etc.):

```bash
# Required when running behind a cloud reverse proxy / container ingress
HOST=0.0.0.0
PORT=3005
TRUST_PROXY=1
```

Start command: `npm start` · Healthcheck endpoint: `GET /api/health`
