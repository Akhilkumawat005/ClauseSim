# ClauseSim — Product Requirements Document (PRD)

## Classification
- **Mode:** Brownfield (maintained under Tier 2 — Production MVP / Professional Tool)
- **Domain:** Legal-tech / formal-methods web workbench & deterministic HTTP API
- **Runtime:** Node.js v24+ native TypeScript, zero external npm dependencies

## Problem & Root Cause
People sign residential leases, freelance agreements, SaaS terms, and insurance policies without seeing how separate clauses interact (for example, *Clause 4.2* early exit colliding with *Clause 11.8* holdover forfeiture). Static AI summaries restate paragraphs smoothly but do not execute the underlying conditional logic, exact arithmetic, timing windows, or statutory overrides.

## Target User & Version-One Scope Ceiling
- **Primary user:** Individual renters, freelancers, SMB buyers, and developers reviewing agreements before signing.
- **Situational trigger:** About to sign or negotiate a contract with penalties, auto-renewals, IP clauses, or cancellation deadlines.
- **Primary action:** Adjust live *What-If* inputs to inspect exact financial exposure, triggering clauses, anomalies, and safer counter-proposals.
- **Explicit non-goals (v1):** User accounts, multi-tenant database storage, payments, attorney-client legal advice, OCR for scanned image PDFs, or automated filing/dispute submission.

## EARS Requirements Traceability
| ID | Requirement (EARS) | Implementation | Status Source |
|---|---|---|---|
| `REQ-01` | The system SHALL evaluate contract rules and formulas strictly through the typed `ExprNode` AST interpreter without `eval()` or `Function()`. | `shared/schema.ts`, `server/src/engine.ts`, `server/src/compiler.ts` | `feature_list.json` |
| `REQ-02` | WHEN analyzing a contract, the system SHALL sweep bounded boundary states (`<= 10,000`) to flag contradictions, deadlocks, and penalty cliffs. | `server/src/engine.ts` | `feature_list.json` |
| `REQ-03` | WHERE a clause defines a Fair Counter-Proposal redline, the system SHALL recompute exposure and produce a copyable negotiation email citing clause IDs. | `server/src/contracts.ts`, `server/src/engine.ts`, `client/src/app.ts` | `feature_list.json` |
| `REQ-04` | WHEN printing, the system SHALL render a print-only brief with metadata, disclaimer, inline SVG graph, itemized ledger, redlines, and anomaly witnesses. | `client/index.html`, `client/src/styles.css`, `client/src/app.ts`, `client/src/graph.ts` | `feature_list.json` |
| `REQ-05` | WHEN requested via `POST /api/sweep2d`, the system SHALL return a bounded 2D grid of contractual and enforceable exposure with cliff flags. | `server/src/engine.ts`, `server/src/index.ts`, `client/src/app.ts` | `feature_list.json` |
| `REQ-06` | WHERE a contract defines timeline events or cure rules, the system SHALL compute daily compounding penalties and per-rule cure-window deadlocks. | `shared/schema.ts`, `server/src/engine.ts`, `server/src/contracts.ts` | `feature_list.json` |
| `REQ-07` | WHEN a user selects a state node or clause, the system SHALL highlight upstream variables and downstream dependent states/transitions. | `client/src/graph.ts`, `client/src/app.ts`, `client/src/styles.css` | `feature_list.json` |
| `REQ-08` | The system SHALL verify `sourceText.slice(start, end) === sourceQuote` and numeric literal grounding on every clause. | `server/src/compiler.ts`, `server/src/engine.ts` | `feature_list.json` |
| `REQ-09` | WHERE a jurisdiction overlay is selected (`california`, `new_york`, `eu_consumer`, `india_contract_act`), the system SHALL display Contractual vs. Enforceable exposure side-by-side. | `shared/statutes.ts`, `server/src/engine.ts`, `server/src/index.ts` | `feature_list.json` |
| `REQ-10` | WHEN requested via `POST /api/goalseek`, the system SHALL return the minimum normalized L1 input change meeting `maxExposure`, or an explicit infeasible verdict. | `server/src/engine.ts`, `server/src/index.ts` | `feature_list.json` |
| `REQ-11` | The system SHALL allow comparing two contracts side-by-side against shared What-If inputs. | `client/src/app.ts` | `feature_list.json` |
| `REQ-12` | WHEN compiling uploaded `.txt`, `.md`, or uncompressed/`FlateDecode` `.pdf` files, the system SHALL cap extracted text at `100 KB`, cap inflated PDF streams at `1 MB`, and scrub PII locally via `redactPiiText()`. | `client/src/pdfExtractor.ts`, `shared/redact.ts`, `client/src/app.ts` | `feature_list.json` |
| `REQ-13` | IF a request violates origin (`403`), content-type (`415`), size (`413`), rate limit (`429`), malformed JSON/URI/Host (`400`), or AST caps, THEN the system SHALL reject it safely without leaking secrets, stack traces, or CRLF log injection. | `server/src/index.ts`, `server/src/compiler.ts`, `SECURITY.md` | `feature_list.json` |
| `REQ-14` | The system SHALL provide a zero-dependency headless Chrome/Edge CDP smoke suite verifying live UI flows. | `server/src/e2e.smoke.ts` | `feature_list.json` |
| `REQ-15` | The system SHALL ship reproducible Docker and Render Blueprint deployment configs using `/healthz` and `/readyz`. | `Dockerfile`, `render.yaml` | `feature_list.json` |

## Privacy & Regulatory Note
ClauseSim runs offline by default with zero persistent storage of custom contracts. Optional Cloud LLM mode sends text to the Google Gemini API only when explicitly chosen by the user. Users in India (DPDP Act, 2023), the EU (GDPR), California (CCPA/CPRA), or other jurisdictions should redact personal data locally first. Technical safeguards do **not** constitute legal compliance or legal advice; qualified legal review is required before relying on contract interpretations.

## Known Limitations & Honest Commercial Evaluation
- **Technical limits:** The offline heuristic parser handles common numbered penalty/notice/deposit/IP clauses; complex multi-party legal prose requires manual review or structured LLM compilation. Scanned or encrypted PDFs are rejected with an inline prompt to paste text.
- **Data-store & auth:** Stateless, single-node in-memory `MAX_CUSTOM_CONTRACTS = 25` FIFO cache (`NOT APPLICABLE` for Postgres/multi-tenant auth at v1 scope).
- **Commercial positioning:** Differentiates from generic PDF summarizers via deterministic math, statutory overrides, and minimum-change Goal-Seek. No customer traction, pricing validation, or revenue claims are made prior to real user testing.
