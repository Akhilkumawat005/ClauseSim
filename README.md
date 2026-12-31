# ClauseSim — Executable Contract & Policy Simulator

**ClauseSim** compiles static legal agreements and policy documents into an **interactive, deterministic finite state machine (FSM) and typed rule AST**. Instead of producing passive AI text summaries that miss cross-clause interactions (such as *Clause 4.2* colliding with *Clause 11.8*), ClauseSim lets you drag live *"What-If"* sliders to watch governing clauses light up, inspect exact itemized equations, and automatically detect contradictions, temporal deadlocks, and predatory penalty cliffs.

- **Live Demo:** [https://clausesim.onrender.com/](https://clausesim.onrender.com/) *(Render free tier may take a few seconds to wake on first load.)*
- **License:** MIT ([LICENSE](LICENSE))

> **Not Legal Advice:** ClauseSim is a deterministic rule-AST simulation tool for educational and pre-negotiation risk analysis only. It does **not** constitute legal advice or create an attorney-client relationship. Consult qualified counsel before signing or disputing any legal agreement.

---

## Why ClauseSim?

- **Deterministic Math & Logic (No Hallucinations):** Optional LLM extraction compiles text into a strict typed JSON/AST (`ExprNode`), while **all rule evaluation, financial formulas, and model checking run 100% deterministically** on the backend.
- **Zero External npm Dependencies:** Runs natively on **Node.js v24+** (`node:http`, `node:crypto`, `node:test`, `node:module` `stripTypeScriptTypes`) and native browser Web APIs — zero `node_modules`, zero external font/CSS CDNs, and offline-ready out of the box.
- **Security & Privacy First:** Strict Content Security Policy (`default-src 'self'`, `style-src 'self'`), zero `innerHTML` / `eval()`, local-first execution, CRLF-sanitized logs, and single-source client-side PII redaction (`shared/redact.ts`).

---

## System Requirements

| Requirement | Details |
|---|---|
| **Runtime** | **Node.js `>= 24.0.0`** (native TypeScript `stripTypeScriptTypes`, `node:test`, native `fetch` & `WebSocket`) |
| **Package Manager / Deps** | **None required** (zero external npm dependencies; no `npm install` step needed) |
| **Browser (UI & E2E)** | Modern Chromium/Chrome/Edge, Firefox, or Safari with ES modules & `DecompressionStream` (Chrome/Edge optional for `npm run test:e2e`) |
| **Container (Optional)** | Docker with `node:24-alpine` ([Dockerfile](Dockerfile)) |
| **Cloud LLM (Optional)** | `GEMINI_API_KEY` for optional Gemini 4 Hydrogen extraction (leave unset for 100% offline deterministic mode) |

### Environment Variables

See [.env.example](.env.example). Never commit real secrets.

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address (defaults to loopback for safety; set `0.0.0.0` in Docker/Render) |
| `PORT` | `3005` | HTTP listening port (Render injects `$PORT` automatically) |
| `TRUST_PROXY` | `0` | Set to `1` behind a trusted reverse proxy (e.g., Render) to honor first `X-Forwarded-For` IP for rate limiting |
| `GEMINI_API_KEY` | *(empty)* | Optional server-side key for Cloud Gemini 4 Hydrogen compilation; never exposed to clients |

---

## Architecture

ClauseSim follows a strict **Compiler → Typed AST → Deterministic Engine → Safe-DOM Visualizer** pipeline so AI/parsing never executes unverified math or logic:

```mermaid
flowchart LR
  subgraph S1["1. Browser Workbench"]
    direction TB
    PDF["pdfExtractor.ts (File Drop + PII Scrub)"]
    UI["app.ts + dom.ts (Zero innerHTML)"]
    GRAPH["graph.ts (Pan/Zoom FSM + Blast Radius)"]
    PDF --> UI
    UI --> GRAPH
  end

  subgraph S2["2. Node 24 HTTP Gate"]
    direction TB
    SEC["index.ts (CSP, 403, 100KB, 429)"]
    TS["stripTypeScriptTypes() ESM"]
    TS --> SEC
  end

  subgraph S3["3. Compiler & Typed AST"]
    direction TB
    COMP["compiler.ts (Heuristic / Gemini 4)"]
    AST["schema.ts (ContractAST <= 32)"]
    COMP --> AST
  end

  subgraph S4["4. Deterministic Engine"]
    direction TB
    STAT["statutes.ts (CA, NY, EU, IN)"]
    ENG["engine.ts (Eval, FSM, 2D, SafePath)"]
    STAT --> ENG
  end

  UI -->|"POST /compile, /evaluate, /sweep2d, /goalseek"| SEC
  SEC --> COMP
  AST --> ENG
  ENG -.->|"Ledger, Trace, State Path & Anomalies"| UI
```

### Architectural Layers

1. **Contract-to-AST Compiler (`server/src/compiler.ts`):**
   - Converts raw contract text (or `.txt`/`.md`/`.pdf` uploads extracted by `client/src/pdfExtractor.ts` and scrubbed by `shared/redact.ts`) into a strict `ContractAST` containing typed variables, FSM `StateNode`s/`StateTransition`s, and `ClauseRule`s.
   - Runs **offline by default** via `compileHeuristicContract` (prioritizing non-penal `refund`/`credit`/`payout` before `termination`, and `forfeit`/`void`/`waive` before `notice`), or optionally via **Gemini 4 Hydrogen** (`GEMINI_API_KEY`, `15s` timeout, `parseUntrustedJson()` stripping `__proto__`/`constructor`/`prototype`, sanitized fallback warnings).
   - Validates through `validateContractAST` (depth `<= 32`, rules `<= 200`, vars `<= 50`, states `<= 100`, transitions `<= 300`, finite bounds/positions, valid enums) and `verifyContractCitations` (`sourceSpan` + numeric literal grounding).
2. **Deterministic Rule Engine & Solvers (`server/src/engine.ts`):**
   - `evaluateContract`: Executes `ExprNode` trees without `eval()`, resolves Fair Counter-Proposal redlines, computes itemized `resolvedEquation` ledgers, traverses the FSM, and runs `evaluateTimeline` with per-rule deadlock detection.
   - `analyzeContract`, `sweep2D`, and `findSafePath`: Bounded within `MAX_SWEEP_STATES = 10,000` to prove contradictions, deadlocks, 2D penalty cliffs, and minimum normalized L1 safe slider paths.
3. **Statutory Override Layer (`shared/statutes.ts`):**
   - Evaluates active contractual effects against static statutory rules (`california`, `new_york`, `eu_consumer`, `india_contract_act`) to compute **Contractual Exposure** vs. **Enforceable Exposure** side-by-side.
4. **Hardened Delivery & Safe-DOM UI (`server/src/index.ts`, `client/`):**
   - Node.js v24 serves `.ts` modules directly via `stripTypeScriptTypes` under strict CSP (`default-src 'self'`, `style-src 'self'`), while `client/src/dom.ts` renders the entire 3-pane workbench and `@media print` brief using `createElement` / `createElementNS` + `textContent`.

---

## Project Layout

```text
clausesim/
├── shared/
│   ├── schema.ts           # Strict typed ContractAST, ExprNode, Timeline, Sweep2D, SafePath schemas
│   ├── statutes.ts         # Static statutory overlays (CA, NY, EU Consumer, Indian Contract Act 1872)
│   └── redact.ts           # Single-source client/test PII scrubber (email, SSN, PAN, card, Aadhaar, phone)
├── server/src/
│   ├── index.ts            # Hardened Node 24 HTTP server, CSP, rate limits, /healthz, /readyz, TS stripper
│   ├── engine.ts           # Deterministic AST interpreter, FSM traverser, model checker, 1D/2D sweep, Goal-Seek
│   ├── compiler.ts         # Offline heuristic legal parser + optional Gemini 4 Hydrogen AST compiler
│   ├── contracts.ts        # 4 built-in multi-clause contracts with redlines, timelines & grounded spans
│   ├── engine.test.ts      # 21 unit, PII-redaction, OpenAPI parity & HTTP security tests (node:test)
│   └── e2e.smoke.ts        # Zero-dependency headless Chrome/Edge CDP E2E smoke suite
├── scripts/
│   └── bench.ts            # Reproducible local engine & HTTP benchmark harness (npm run bench)
├── client/
│   ├── index.html          # Shell + persistent muted legal disclaimer + print-brief mount
│   ├── favicon.svg         # Vector brand icon
│   └── src/
│       ├── app.ts          # Linear/Vercel-style 3-pane workbench (safe DOM APIs only)
│       ├── graph.ts        # Interactive pan/zoom/drag FSM canvas (auto-fit ResizeObserver) + print snapshot
│       ├── dom.ts          # createElement / createElementNS + textContent helpers (zero innerHTML)
│       ├── pdfExtractor.ts # Zero-dep .txt/.md/.pdf extractor with 100 KB text & 1 MB deflate caps
│       └── styles.css      # Restrained dark theme, responsive breakpoints, tabular numerals & @media print
├── contracts/
│   └── openapi.json        # Canonical OpenAPI 3.1.0 API specification (live parity-tested)
├── docs/
│   ├── prd.md              # Product requirements (EARS), scope ceiling, privacy & limitations
│   └── adr/
│       └── 001-deterministic-ast-engine.md # Architecture Decision Record
├── .github/workflows/ci.yml# Node 24 CI: unit tests, E2E smoke, TS stripping, safe-DOM audit, Gitleaks scan
├── Dockerfile              # node:24-alpine container (non-root USER node, /healthz healthcheck)
├── render.yaml             # Render Blueprint deployment config (/readyz readiness probe)
├── .env.example            # Optional HOST, PORT, TRUST_PROXY, GEMINI_API_KEY template
├── AGENTS.md               # Concise operating contract & verified commands for coding agents
├── DESIGN.md               # CSS token inventory, typography, layout & print brief contract
├── VOICE.md                # Terminology, microcopy, disclaimer & error-message guide
├── feature_list.json       # Requirement traceability & verification status matrix
├── progress.md             # Verified progress, live QA log & handover record
├── SECURITY.md             # Threat model, built-in defenses & vulnerability reporting
└── LICENSE                 # MIT License (Copyright 2026 Akhilesh Kumawat)
```

---

## Implemented Features

1. **Live Redline & Counter-Proposal Diff**
   - Predefined **Fair Counter-Proposal** presets on built-in trap clauses (Lease *Clause 4.2* & *11.8*, Freelance *Clause 8.4* & *12.2*, SaaS *Clause 5.2* & *14.1*, Insurance *Clause 4.1*).
   - Per-clause **Apply Fair Counter-Proposal / Revert Redline** toggles with immediate UI feedback and staleness guards, plus a **Generate Redline Email** generator citing exact clause IDs, baseline vs. proposed wording, dollar exposure savings, and resolved anomalies.
2. **Print-Ready Legal Risk Brief**
   - **Print / Save PDF Brief** (`@media print`) renders contract metadata, non-legal-advice disclaimer, an embedded inline SVG state-machine diagram, itemized `resolvedEquation` ledger, active redline diffs, and all anomaly witness counterexamples.
3. **1D Sensitivity Curve & 2D Penalty Cliff Heatmap**
   - Batched `POST /api/sweep1d` (16 points in 1 request, capped at `200` points) and bounded `12×12` grid sweep (`POST /api/sweep2d`, capped inside `MAX_SWEEP_STATES = 10,000`) with a **1D Curve | 2D Heatmap** toggle, X/Y variable selectors, hover tooltips, cliff cell outlines, and click-to-jump-to-state.
4. **Multi-Step Timeline & Cure-Window Simulation**
   - Evaluates ordered temporal sequences (`NoticeSent -> CureDeadline -> TerminationDate`), daily compounding accrual, and per-rule temporal cure-window deadlocks (e.g., 5-day cure expiring before 7-day certified-mail delivery lead time).
   - Horizontal timeline SVG with `60px` horizontal padding and alternating top/bottom staggered labels with hover `<title>` tooltips.
5. **Clause Blast-Radius Highlighting**
   - Clicking (or pressing `Enter`/`Space` on) any state node or clause card computes upstream input variables and downstream impacted states, transitions, and clauses from seed nodes, dimming unrelated nodes/edges and displaying a docked **Blast Radius** chip strip (`Esc` to clear).
6. **Strict Citation Grounding with Character Offsets**
   - Post-compile verifier checks `sourceText.slice(start, end) === sourceQuote` and verifies numeric literals in `conditionAST` / `formulaAST` appear within the cited span, flagging mismatches with an **Ungrounded Citation** warning badge.
7. **Jurisdiction & Statutory Override Layer (`shared/statutes.ts`)**
   - Live selector for **None (Contract Only)**, **California**, **New York**, **EU Consumer**, and **Indian Contract Act (1872)**.
   - Displays **Contractual Exposure** and **Enforceable Exposure** side-by-side and stamps overridden terms with `STATUTE OVERRIDE` + statutory citations.
8. **Goal-Seek "Safe Path Finder"**
   - Minimum normalized L1-distance solver (`POST /api/goalseek`) finds the fewest/smallest slider adjustments that keep exposure at or below your target cap (or returns `"No safe path within bounds"`).
9. **Side-by-Side Contract Comparison**
   - **Compare** modal evaluates any two contracts simultaneously against shared What-If sliders, showing Contractual Exposure, Enforceable Exposure, Active Traps, and Worst-Case Delta.
10. **Client-Side File Drop (`.txt`, `.md`, `.pdf`) & PII Redaction**
    - Drag-and-drop file picker inside **+ Compile Contract** (`100 KB` extracted-text cap; zero-dependency browser PDF parser with `1 MB` `DecompressionStream('deflate')` cap, encrypted/scanned fallback notice, and inline warnings that preserve loaded text).
    - Local **Redact PII** scrubber (`shared/redact.ts`) masking emails, SSN, PAN, 13–19 digit payment cards (matched before 12-digit Aadhaar so trailing card digits never leak), Aadhaar, and phone numbers, plus **Auto-redact PII before compile** toggle and live Offline vs. Cloud LLM privacy badge.
11. **Linear/Vercel-Style Workbench UI & Shortcuts**
    - Single-row command header with unified telemetry summary (`Contradictions · Traps · Deadlocks · States`), **Copy Link** (built-in contracts only), **Compare**, **Actions / Export ▾** (Redline Email, Print Brief, Export Audit JSON), and **+ Compile Contract**.
    - Left-pane **Quick Scenario** preset chips, proportional penalty/forfeiture/credit bar, and compact `?`-tooltip sliders.
    - Right-pane **All | Triggered | Conflicts** filter chips, wrapped `key=value` trace binding chips, and a fixed-height scrollable AST JSON viewer (`460px` max height) with **Copy JSON**.
    - Accessibility & shortcuts: `:focus-visible` outlines, `prefers-reduced-motion`, `role="dialog"` / `aria-modal="true"` modals, `role="button"` / keyboard-operable nodes & clauses, `Esc` to close modals/dropdowns or clear Blast Radius, and `0` to fit the state graph.
12. **Zero-Dependency Headless Browser E2E Smoke Suite**
    - `server/src/e2e.smoke.ts` uses Node.js v24 built-in `fetch` + `WebSocket` over Chrome DevTools Protocol (`--headless=new`) to verify SVG graph rendering, slider updates, statutory overrides, Timeline SVG, AST viewer & binding chips, Blast Radius node dimming, Compare modal, PII redaction, and zero console errors (exits `0` with a skipped notice if Chrome/Edge or CDP port is unavailable).

---

## Requirements Traceability & Status

Authoritative machine-readable status lives in [feature_list.json](feature_list.json):

| ID | Requirement | Status |
|---|---|---|
| `REQ-01` | Typed `ContractAST` & Deterministic Rule Engine | `VERIFIED` |
| `REQ-02` | Bounded Model Checker (Contradictions, Deadlocks, Penalty Cliffs) | `VERIFIED` |
| `REQ-03` | Live Fair Counter-Proposal Redlines & Email Generator | `VERIFIED` |
| `REQ-04` | Print-Ready Legal Risk Brief (`@media print`) | `IMPLEMENTED — NOT VERIFIED` *(mount & button verified live; OS print-preview PDF not opened in headless browser)* |
| `REQ-05` | 2D Penalty Cliff Heatmap & 1D Sensitivity Curve | `VERIFIED` |
| `REQ-06` | Multi-Step Timeline & Cure-Window Deadlock Evaluation | `VERIFIED` |
| `REQ-07` | Clause Blast-Radius Highlighting & Accessible State Graph | `IMPLEMENTED — NOT VERIFIED` *(strip & `Esc` verified live; `fitView` + node-dimming fix in `aad5e67` verified locally)* |
| `REQ-08` | Strict Character-Offset Citation Grounding Verifier | `VERIFIED` |
| `REQ-09` | Jurisdiction & Statutory Override Layer (CA, NY, EU, India 1872) | `VERIFIED` |
| `REQ-10` | Goal-Seek Safe Path Finder (Min Normalized L1 Solver) | `VERIFIED` |
| `REQ-11` | Side-by-Side Contract Comparison Mode | `VERIFIED` |
| `REQ-12` | Client-Side File Drop (`.txt`/`.md`/`.pdf`) & Local PII Redaction | `VERIFIED` |
| `REQ-13` | HTTP Hardening, CSP, Rate Limits, Log Sanitization, Probes & Shutdown | `VERIFIED` |
| `REQ-14` | Headless Chrome/Edge CDP E2E Smoke Suite | `BLOCKED` *(skipped inside restricted sandbox; run `npm run test:e2e` locally with Chrome/Edge)* |
| `REQ-15` | Live Cloud Deployment (Render Blueprint) | `VERIFIED` *(live at `https://clausesim.onrender.com/`)* |

---

## Built-In Contract Library

| ID | Agreement | Highlighted Interactions & Edge Cases |
|---|---|---|
| `residential-lease` | Apex Urban Lofts Residential Lease | *Clause 4.2* (2-month break fee) + *Clause 11.8* (`<60d` notice holdover & deposit forfeiture contradicting *Clause 9.1*) + *Clause 7.4* interstate/SCRA shields |
| `freelance-msa` | Nexus Agency Freelance MSA | *Clause 3.1* late interest + *Clause 8.4* unpaid IP assignment trap + *Clause 12.2* forced-work suspension deadlock & 5d cure vs. 7d delivery deadlock |
| `saas-enterprise` | CloudScale AI Enterprise SaaS Terms | *Clause 5.2* 90d auto-renewal (+22% uplift) + *Clause 9.3* SLA credit disqualification + *Clause 14.1* 7d purge vs. 30d export SLA deadlock |
| `insurance-policy` | ShieldGuard Auto & Renters Policy #SG-884 | *Clause 4.1* 14d interstate move coverage void + *Clause 7.9* gig/rideshare app exclusion contradicting *Clause 2.3* |

---

## Security & Privacy Controls

See [SECURITY.md](SECURITY.md) for the full threat model. Key built-in protections:
- **AST & Solver Caps:** `MAX_AST_DEPTH = 32`, `MAX_RULES = 200`, `MAX_VARIABLES = 50`, `MAX_STATES = 100`, `MAX_TRANSITIONS = 300`, `MAX_SWEEP_STATES = 10_000`, `Number.isFinite()` checks, enum validation, and division-by-zero guards.
- **HTTP Hardening:** `127.0.0.1` default host, socket timeouts (`headersTimeout = 10s`, `requestTimeout = 15s`, `keepAliveTimeout = 5s`), `100 KB` `POST` body cap (`413`), `Content-Type: application/json` check (`415`), same-origin `Origin` check (`403`), malformed URL/`Host`/URI guards (`400`), prototype-pollution key stripping (`__proto__`, `constructor`, `prototype`) on both incoming `POST` bodies and Gemini JSON output, per-IP rate limiting (`20 req/min` on `/api/compile`, `120 req/min` on other `POST` routes → `429` with `X-RateLimit-*` & `Retry-After`), CRLF-sanitized request logs, sanitized `400`/`500` errors, and `15s` timeout on optional outbound Gemini calls.
- **Bounded Memory & Zero Custom Persistence:** Custom compiled contracts are isolated under `custom-<uuid>` IDs (cannot overwrite built-in contracts) with `MAX_CUSTOM_CONTRACTS = 25` FIFO eviction. Custom pasted text is never persisted to `localStorage` or URL hash permalinks. `GET /api/health` exposes only `cloudLlmEnabled: boolean` (never `GEMINI_API_KEY`).
- **CSP & Safe-DOM Gate:** Server sends `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`. CI rejects `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(`, `new Function(`, and inline HTML `style="..."` across `shared/` and `client/src/`.

---

## API Endpoints

Canonical OpenAPI 3.1.0 contract: [contracts/openapi.json](contracts/openapi.json) *(all 12 routes are parity-tested in `server/src/engine.test.ts`)*:

| Method | Endpoint | Purpose | Key Status Codes |
|---|---|---|---|
| `GET` | `/healthz` | Process liveness probe (`Dockerfile` healthcheck) | `200` |
| `GET` | `/readyz` | Readiness probe (Render `healthCheckPath`) | `200`, `503` (draining) |
| `GET` | `/api/health` | Engine health, loaded count, `cloudLlmEnabled` boolean | `200` |
| `GET` | `/api/statutes` | Supported jurisdictions and statutory rules | `200` |
| `GET` | `/api/contracts` | All contracts with baseline analysis & default evaluation | `200` |
| `GET` | `/api/contracts/:id` | Single contract AST, analysis & evaluation | `200`, `400`, `404` |
| `POST` | `/api/evaluate` | Deterministic evaluation (`inputs`, `jurisdiction`, `activeRedlineIds`) | `200`, `400`, `403`, `404`, `413`, `415`, `429` |
| `POST` | `/api/analyze` | Bounded model-checker anomaly scan (`<= 10,000` states) | `200`, `400`, `403`, `404`, `413`, `415`, `429` |
| `POST` | `/api/sweep1d` | Batched 1D sensitivity curve (`varX`, `points`, max `200`) | `200`, `400`, `403`, `404`, `413`, `415`, `429` |
| `POST` | `/api/sweep2d` | Bounded 2D grid sweep (`varX`, `varY`, `gridSize`) | `200`, `400`, `403`, `404`, `413`, `415`, `429` |
| `POST` | `/api/goalseek` | Minimum-change Safe Path Finder (`maxExposure`) | `200`, `400`, `403`, `404`, `413`, `415`, `429` |
| `POST` | `/api/compile` | Compile raw text (`heuristic` offline or optional `gemini`) | `200`, `400`, `403`, `413`, `415`, `429` |

---

## Running Locally & Testing (Node.js v24+)

```bash
# 1. Clone the repository (zero npm install needed)
git clone https://github.com/Akhilkumawat005/clausesim.git
cd clausesim

# 2. Run unit, PII-redaction, OpenAPI parity & HTTP security tests (21 tests)
npm test

# 3. Run reproducible local engine & HTTP benchmarks
npm run bench

# 4. Run headless Chrome/Edge CDP E2E smoke test
npm run test:e2e

# 5. Start ClauseSim server & UI (binds to 127.0.0.1:3005)
npm start

# Optional: auto-reload during development
npm run dev
```

Open **http://127.0.0.1:3005** in your browser. Set `GEMINI_API_KEY` in your environment (see [.env.example](.env.example)) only if you want to enable optional Cloud Gemini 4 Hydrogen compilation.

### Reproducible Local Benchmarks (`npm run bench`)

Measured via [scripts/bench.ts](scripts/bench.ts) on `Node v24.18.0 | win32 x64` (JIT-warmed, loopback HTTP for the 1D curve comparison):

| Operation | p50 | p95 | Max / Quota |
|---|---|---|---|
| `evaluateContract` (Residential Lease) | `0.02 ms` | `0.04 ms` | `0.72 ms` |
| `analyzeContract` (375 boundary states) | `4.60 ms` | `5.83 ms` | `9.82 ms` |
| `sweep1D` (16 points) | `0.11 ms` | `0.24 ms` | `0.49 ms` |
| `sweep2D` (`12×12` = 144 cells) | `1.00 ms` | `1.25 ms` | `1.40 ms` |
| `findSafePath` (`cap = 0`) | `9.89 ms` | `10.86 ms` | `10.86 ms` |

**1D Curve HTTP Before → After (10 loopback runs):**

| Implementation | p50 Latency | p95 Latency | HTTP Requests / Refresh | Refreshes / Min (`120 req/min` cap) |
|---|---|---|---|---|
| **Before:** 16 serial `POST /api/evaluate` | `235.78 ms` | `250.72 ms` | `16` | `7.5` |
| **After:** 1 batched `POST /api/sweep1d` | `15.83 ms` | `18.17 ms` | `1` | `120` |

### CI Pipeline ([.github/workflows/ci.yml](.github/workflows/ci.yml))
- Runs on push/PR to `main` / `master` with `permissions: contents: read`.
- Executes `npm test`, `npm run test:e2e`, `stripTypeScriptTypes` + `node --check` + forbidden DOM/eval/inline-style verification across `shared/` and `client/src/`, and `gitleaks/gitleaks-action@v2` secret scanning.

---

## Deploying Live on Render (or Docker)

ClauseSim ships with [render.yaml](render.yaml) and [Dockerfile](Dockerfile) (`node:24-alpine`, non-root `USER node`).

1. Push this repository to GitHub (`main` branch).
2. In Render Dashboard, choose **New + → Blueprint** and connect your repository.
3. Render automatically configures Docker runtime, `/readyz` readiness probe, `HOST=0.0.0.0`, `TRUST_PROXY=1`, and `NODE_ENV=production` (leave `GEMINI_API_KEY` blank for offline mode).
4. After deploy, verify `GET /healthz` (`200`), `GET /readyz` (`200`), and `GET /api/health` (`200`, `cloudLlmEnabled: false` when offline).

For Docker locally:

```bash
docker build -t clausesim .
docker run --rm -p 3005:3005 -e HOST=0.0.0.0 -e TRUST_PROXY=0 clausesim
```

*(Docker's internal `HEALTHCHECK` probes `GET /healthz`.)*

---

## Documentation Index

- [docs/prd.md](docs/prd.md) — Product requirements (EARS), scope ceiling, privacy note & limitations
- [docs/adr/001-deterministic-ast-engine.md](docs/adr/001-deterministic-ast-engine.md) — Why a zero-dependency typed AST engine on Node.js v24
- [contracts/openapi.json](contracts/openapi.json) — Canonical OpenAPI 3.1.0 API specification
- [DESIGN.md](DESIGN.md) — Design tokens, typography, layout & print brief contract
- [VOICE.md](VOICE.md) — Product voice, terminology, error-message & disclaimer guide
- [SECURITY.md](SECURITY.md) — Threat model, built-in defenses & vulnerability reporting
- [AGENTS.md](AGENTS.md) — Operating contract & verified commands for coding agents
- [feature_list.json](feature_list.json) & [progress.md](progress.md) — Traceability matrix & verified progress log

---

## Known Limitations

- **Offline heuristic parser:** Handles common numbered penalty, late-fee, notice, renewal, deposit, refund, and IP clauses; complex multi-party legal prose requires manual review or optional structured LLM compilation.
- **PDF extraction:** Zero-dependency browser extractor parses uncompressed and `FlateDecode` streams; scanned image-only or encrypted PDFs are rejected with an inline prompt to paste text instead.
- **Stateless storage:** No database, user accounts, or multi-tenant storage (`MAX_CUSTOM_CONTRACTS = 25` FIFO in-memory cache).
- **Legal disclaimer:** Technical safeguards and static statute overlays do **not** constitute legal advice or proof of regulatory compliance.

---

## License

MIT License — see [LICENSE](LICENSE).
