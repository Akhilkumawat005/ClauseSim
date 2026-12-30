# ClauseSim — Executable Contract & Policy Simulator

**ClauseSim** compiles static legal agreements and policy documents into an **interactive, deterministic finite state machine (FSM) and typed rule AST**. Instead of producing passive AI text summaries that miss cross-clause interactions (such as *Clause 4.2* colliding with *Clause 11.8*), ClauseSim lets you drag live *"What-If"* sliders to watch governing clauses light up, inspect exact itemized equations, and automatically detect contradictions, temporal deadlocks, and predatory penalty cliffs.

> **Not Legal Advice:** ClauseSim is a deterministic rule-AST simulation tool for educational and pre-negotiation risk analysis only. It does **not** constitute legal advice or create an attorney-client relationship. Consult qualified counsel before signing or disputing any legal agreement.

---

## Why ClauseSim?

- **Deterministic Math & Logic (No Hallucinations):** Optional LLM extraction compiles text into a strict typed JSON/AST (`ExprNode`), while **all rule evaluation, financial formulas, and model checking run 100% deterministically** on the backend.
- **Zero External npm Dependencies:** Runs natively on **Node.js v24+** (`node:http`, `node:test`, `node:module` `stripTypeScriptTypes`) and native browser Web APIs — zero `node_modules`, zero external font/CSS CDNs, and offline-ready out of the box.
- **Security & Privacy First:** Strict Content Security Policy (`default-src 'self'`, `style-src 'self'`), zero `innerHTML` / `eval()`, local-first execution, and client-side PII redaction.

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
   - Converts raw contract text (or `.txt`/`.md`/`.pdf` uploads scrubbed by `client/src/pdfExtractor.ts`) into a strict `ContractAST` containing typed variables, FSM `StateNode`s/`StateTransition`s, and `ClauseRule`s.
   - Runs **offline by default** via `compileHeuristicContract`, or optionally via **Gemini 4 Hydrogen** (`GEMINI_API_KEY`, `15s` timeout), followed by `validateContractAST` (depth `<= 32`, rules `<= 200`, vars `<= 50`) and `verifyContractCitations` (`sourceSpan` + numeric literal grounding).
2. **Deterministic Rule Engine & Solvers (`server/src/engine.ts`):**
   - `evaluateContract`: Executes `ExprNode` trees without `eval()`, resolves Fair Counter-Proposal redlines, computes itemized `resolvedEquation` ledgers, traverses the FSM, and runs `evaluateTimeline`.
   - `analyzeContract`, `sweep2D`, and `findSafePath`: Bounded within `MAX_SWEEP_STATES = 10,000` to prove contradictions, deadlocks, 2D penalty cliffs, and minimum-L1 safe slider paths.
3. **Statutory Override Layer (`shared/statutes.ts`):**
   - Evaluates active contractual effects against static statutory rules (`california`, `new_york`, `eu_consumer`, `india_contract_act`) to compute **Contractual Exposure** vs. **Enforceable Exposure** side-by-side.
4. **Hardened Delivery & Safe-DOM UI (`server/src/index.ts`, `client/`):**
   - Node.js v24 serves `.ts` modules directly via `stripTypeScriptTypes` under strict CSP (`default-src 'self'`, `style-src 'self'`), while `client/src/dom.ts` renders the entire 3-pane workbench and `@media print` brief using `createElement` / `createElementNS` + `textContent`.

---

## Core Architecture & Project Layout

```text
clausesim/
├── shared/
│   ├── schema.ts           # Strict typed ContractAST, ExprNode, Timeline, Sweep2D, SafePath schemas
│   ├── statutes.ts         # Static statutory overlays (CA, NY, EU Consumer, Indian Contract Act 1872)
│   └── redact.ts           # Single-source client/test PII scrubber (email, SSN, PAN, card, Aadhaar, phone)
├── server/src/
│   ├── index.ts            # Hardened Node 24 HTTP server, CSP, rate limits, /healthz, /readyz, TS stripper
│   ├── engine.ts           # Deterministic AST interpreter, FSM traverser, model checker, 2D sweep, Goal-Seek
│   ├── compiler.ts         # Offline heuristic legal parser + optional Gemini 4 Hydrogen AST compiler
│   ├── contracts.ts        # 4 built-in multi-clause contracts with redlines, timelines & grounded spans
│   ├── engine.test.ts      # 20 unit, PII-redaction, OpenAPI parity & HTTP security tests (node:test)
│   └── e2e.smoke.ts        # Zero-dependency headless Chrome/Edge CDP E2E smoke suite
├── client/
│   ├── index.html          # Shell + persistent muted legal disclaimer + print-brief mount
│   ├── favicon.svg         # Vector brand icon
│   └── src/
│       ├── app.ts          # Linear/Vercel-style 3-pane workbench (safe DOM APIs only)
│       ├── graph.ts        # Interactive pan/zoom/drag state-machine SVG/node canvas + print snapshot
│       ├── dom.ts          # createElement / createElementNS + textContent helpers (zero innerHTML)
│       ├── pdfExtractor.ts # Zero-dep .txt/.md/.pdf extractor with 100 KB text & 1 MB deflate caps
│       └── styles.css      # Restrained dark theme, tabular numerals & @media print Risk Brief
├── contracts/
│   └── openapi.json        # Canonical OpenAPI 3.1.0 API specification (parity-tested)
├── docs/
│   ├── prd.md              # Product requirements (EARS), scope ceiling, privacy & limitations
│   └── adr/
│       └── 001-deterministic-ast-engine.md # Architecture Decision Record
├── .github/workflows/ci.yml# Node 24 CI: unit tests, E2E smoke, TS stripping, safe-DOM audit, Gitleaks scan
├── Dockerfile              # node:24-alpine container (non-root USER node, /healthz healthcheck)
├── render.yaml             # One-click Render Blueprint deployment config (/readyz readiness probe)
├── .env.example            # Optional HOST, PORT, TRUST_PROXY, GEMINI_API_KEY template
├── AGENTS.md               # Concise operating contract & verified commands for coding agents
├── DESIGN.md               # CSS token inventory, typography, layout & print brief contract
├── VOICE.md                # Terminology, microcopy, disclaimer & error-message guide
├── feature_list.json       # Requirement traceability & verification status matrix
├── progress.md             # Verified progress, adversarial audit log & owner handover
├── SECURITY.md             # Threat model, built-in defenses & vulnerability reporting
└── LICENSE                 # MIT License (Copyright 2026 Akhilesh Kumawat)
```

---

## Implemented Features

1. **Live Redline & Counter-Proposal Diff**
   - Predefined **Fair Counter-Proposal** presets on built-in trap clauses (e.g., Lease *Clause 4.2* & *11.8*, Freelance *Clause 8.4* & *12.2*, SaaS *Clause 5.2* & *14.1*, Insurance *Clause 4.1*).
   - Per-clause **Apply Fair Counter-Proposal / Revert Redline** toggles and a **Generate Redline Email** generator citing exact clause IDs, baseline vs. proposed wording, dollar exposure savings, and resolved anomalies.
2. **Print-Ready Legal Risk Brief**
   - **Print / Save PDF Brief** (`@media print`) renders contract metadata, non-legal-advice disclaimer, an embedded inline SVG state-machine diagram, itemized `resolvedEquation` ledger, active redline diffs, and all anomaly witness counterexamples.
3. **2D Penalty Cliff Heatmap & 1D Sensitivity Curve**
   - Bounded `12×12` grid sweep (`POST /api/sweep2d`, capped inside `MAX_SWEEP_STATES = 10,000`) with a **1D Curve | 2D Heatmap** toggle, X/Y variable selectors, hover tooltips, cliff cell outlines, and click-to-jump-to-state.
4. **Multi-Step Timeline & Cure-Window Simulation**
   - Evaluates ordered temporal sequences (`NoticeSent -> CureDeadline -> TerminationDate`), daily compounding accrual, and temporal cure-window deadlocks (e.g., 5-day cure expiring before 7-day certified-mail delivery lead time).
   - Horizontal timeline SVG with `60px` horizontal padding and alternating top/bottom staggered labels with hover `<title>` tooltips.
5. **Clause Blast-Radius Highlighting**
   - Clicking any state node or clause card computes upstream input variables and downstream impacted states, transitions, and clauses, dimming unrelated nodes/edges and displaying a docked **Blast Radius** chip strip (`Esc` to clear).
6. **Strict Citation Grounding with Character Offsets**
   - Post-compile verifier checks `sourceText.slice(start, end) === sourceQuote` and verifies numeric literals in `conditionAST` / `formulaAST` appear within the cited span, flagging mismatches with an **Ungrounded Citation** warning badge.
7. **Jurisdiction & Statutory Override Layer (`shared/statutes.ts`)**
   - Live selector for **None (Contract Only)**, **California**, **New York**, **EU Consumer**, and **Indian Contract Act (1872)**.
   - Displays **Contractual Exposure** and **Enforceable Exposure** side-by-side and stamps overridden terms with `STATUTE OVERRIDE` + statutory citations.
8. **Goal-Seek "Safe Path Finder"**
   - Minimum normalized L1-distance solver (`POST /api/goalseek`) finds the fewest/smallest slider adjustments that keep exposure at or below your target cap (or reports `"No safe path within bounds"`).
9. **Side-by-Side Contract Comparison**
   - **Compare** modal evaluates any two contracts simultaneously against shared What-If sliders, showing Contractual Exposure, Enforceable Exposure, Active Traps, and Worst-Case Delta.
10. **Client-Side File Drop (`.txt`, `.md`, `.pdf`) & PII Redaction**
    - Drag-and-drop file picker inside **+ Compile Contract** (`100 KB` extracted-text cap; zero-dependency browser PDF parser with `1 MB` `DecompressionStream('deflate')` cap and encrypted/scanned fallback notice).
    - Local **Redact PII** scrubber (emails, phone numbers, SSN, PAN, Aadhaar, card numbers) + **Auto-redact PII before compile** toggle + live Offline vs. Cloud LLM privacy badge.
11. **Linear/Vercel-Style Workbench UI & Shortcuts**
    - Single-row command header with unified telemetry summary (`Contradictions · Traps · Deadlocks · States`), **Copy Link** (built-in contracts only), **Compare**, **Actions / Export ▾**, and **+ Compile Contract**.
    - Left-pane **Quick Scenario** preset chips, proportional penalty/forfeiture/credit bar, and compact `?`-tooltip sliders.
    - Right-pane **All | Triggered | Conflicts** filter chips, wrapped `key=value` trace binding chips, and a fixed-height scrollable AST JSON viewer with **Copy JSON**.
    - Keyboard shortcuts: `Esc` closes modals/dropdowns or clears Blast Radius; `0` fits the state graph to view.
12. **Zero-Dependency Headless Browser E2E Smoke Suite**
    - `server/src/e2e.smoke.ts` uses Node.js v24 built-in `fetch` + `WebSocket` over Chrome DevTools Protocol (`--headless=new`) to verify SVG graph rendering, live slider exposure updates, statutory overrides, and zero console errors (cleanly skipping with exit `0` if Chrome/Edge is absent).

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
- **AST & Solver Caps:** `MAX_AST_DEPTH = 32`, `MAX_RULES = 200`, `MAX_VARIABLES = 50`, `MAX_SWEEP_STATES = 10_000`, `Number.isFinite()` checks, and division-by-zero guards.
- **HTTP Hardening:** `127.0.0.1` default host, socket timeouts (`headersTimeout = 10s`, `requestTimeout = 15s`, `keepAliveTimeout = 5s`), `100 KB` `POST` body cap (`413`), `Content-Type: application/json` check (`415`), same-origin `Origin` check (`403`), prototype-pollution key stripping (`__proto__`, `constructor`, `prototype`), per-IP rate limiting (`20 req/min` on `/api/compile`, `120 req/min` on other `POST` routes -> `429`), sanitized `400`/`500` errors, and `15s` timeout on optional outbound Gemini calls.
- **Zero Custom Text Persistence:** Custom pasted contracts are never persisted to `localStorage` or serialized into URL hash permalinks. `GET /api/health` exposes only `cloudLlmEnabled: boolean` (never `GEMINI_API_KEY`).

---

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/healthz` | Process liveness probe (`Dockerfile` healthcheck) |
| `GET` | `/readyz` | Readiness probe (`503` during graceful shutdown; Render `healthCheckPath`) |
| `GET` | `/api/health` | Engine health, loaded count, `cloudLlmEnabled` boolean |
| `GET` | `/api/statutes` | Supported jurisdictions and statutory rules |
| `GET` | `/api/contracts` | All contracts with baseline analysis & default evaluation |
| `GET` | `/api/contracts/:id` | Single contract AST, analysis & evaluation |
| `POST` | `/api/evaluate` | Deterministic evaluation (`inputs`, `jurisdiction`, `activeRedlineIds`) |
| `POST` | `/api/analyze` | Bounded model-checker anomaly scan |
| `POST` | `/api/sweep2d` | Bounded 2D grid sweep (`varX`, `varY`, `gridSize`) |
| `POST` | `/api/goalseek` | Minimum-change Safe Path Finder (`maxExposure`) |
| `POST` | `/api/compile` | Compile raw text (`heuristic` offline or optional `gemini`) |

---

## Running Locally (Node.js v24+)

```bash
# 1. Run unit, PII-redaction, OpenAPI parity & HTTP security tests (20 tests)
npm test

# 2. Run headless Chrome/Edge CDP E2E smoke test
npm run test:e2e

# 3. Start ClauseSim server & UI (binds to 127.0.0.1:3005)
npm start
```

Open **http://127.0.0.1:3005** in your browser. Optionally copy `.env.example` or set `GEMINI_API_KEY` in your environment to enable Cloud Gemini 4 Hydrogen compilation.

---

## Deploying Live on Render (or Docker)

ClauseSim ships with [render.yaml](render.yaml) and [Dockerfile](Dockerfile) (`node:24-alpine`).

1. Push this repository to GitHub (`main` branch).
2. In Render Dashboard, choose **New + → Blueprint** and connect your repository.
3. Render automatically configures Docker runtime, `/api/health` healthcheck, `HOST=0.0.0.0`, `TRUST_PROXY=1`, and `NODE_ENV=production` (leave `GEMINI_API_KEY` blank for offline mode).

For other Node.js v24+ / container platforms, set `HOST=0.0.0.0`, `PORT=3005` (or platform `$PORT`), `TRUST_PROXY=1`, and run `npm start`.

---

## License

MIT License — see [LICENSE](LICENSE).
