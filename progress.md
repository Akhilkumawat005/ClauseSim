# ClauseSim Engineering Progress & Handover

## Live Verification of `aad5e67` (`https://clausesim.onrender.com/`, 2026-12-31)
- **Graph `fitView()`:** `VERIFIED` — `0/6` nodes clipped at both `1440×900` (`80%` zoom) and `1000×800` (`49%` zoom via `ResizeObserver`).
- **Blast Radius Node Dimming:** `VERIFIED` — Clicking `Clause 3.4` highlighted `3` nodes (`Clause 1.1`, `Clause 3.4`, `Clause 11.8`), dimmed `3` (`Clause 4.2`, `Clause 7.4`, `Clause 9.1`), and `Esc` cleared back to `0`.
- **Redline First-Click Toggle:** `VERIFIED` — Single click on `Clause 4.2` flipped button to `Revert Redline` and lowered exposure `$12,600` → `$9,800`.
- **Heuristic Clause Classification (`SAMPLE_UNFAIR_CONTRACT`):** `VERIFIED` — `Clause 9.1` (`credit`), `Clause 11.8` (`forfeiture`), `9.1 vs 11.8` conflict flagged, and `Payment Days Late 0 → 10` increased exposure `$10,450` → `$10,800` (`+$350`).
- **Console / Probes:** `0` console errors, `0` post-wakeup 4xx/5xx errors; `/healthz` and `/readyz` returned `200`.

## Slices Completed Locally After `0c84558` (Ready to Push)
1. **Slice 2 — Batched `POST /api/sweep1d` (`shared/schema.ts`, `server/src/engine.ts`, `server/src/index.ts`, `client/src/app.ts`, `contracts/openapi.json`):**
   - Replaced 16 serial `POST /api/evaluate` requests per 1D curve refresh with 1 bounded `POST /api/sweep1d` request (max `200` points, `100 KB` cap, `413`/`429` protected).
   - OpenAPI 3.1.0 spec expanded to **12** parity-tested routes.
2. **Slice 3 — Reproducible Benchmarks (`scripts/bench.ts`, `package.json`, `README.md`):**
   - `npm run bench` measured on `Node v24.18.0 | win32 x64`:
     - `evaluateContract`: `p50=0.02ms`, `p95=0.04ms`
     - `analyzeContract` (`375` states): `p50=4.6ms`, `p95=5.83ms`
     - `sweep1D` (`16` pts): `p50=0.11ms`, `p95=0.24ms`
     - `sweep2D` (`12×12` = `144` cells): `p50=1ms`, `p95=1.25ms`
     - `findSafePath` (`cap=0`): `p50=9.89ms`, `p95=10.86ms`
     - **1D Curve HTTP (10 loopback runs):** `235.78 ms` → **`15.83 ms`** p50 (`250.72 ms` → **`18.17 ms`** p95), `16` → **`1`** request/refresh (`7.5` → **`120`** refreshes/min quota).
3. **Final `1000×800` Narrow-Viewport & `HEAD` Polish (`client/src/styles.css`, `client/src/app.ts`, `server/src/index.ts`):**
   - Added `flex-shrink: 0` on `.seg-toggle` so `2D Heatmap` never clips at `1000px`.
   - Allowed `.exposure-label` wrapping (`9.5px`, `overflow-wrap: break-word`) so dual KPI headers never collide at `265px`.
   - Wrapped Goal-Seek input + `Find Safe Path` button row so it never clips.
   - Added `HEAD` support for `/`, static assets, `/healthz`, `/readyz`, `/api/health`, and `/favicon.ico` (unit-tested; fixes `HEAD / -> 404` seen during Render wake-up).

## Verification Commands & Exact Status
- `npm test`: `21/21 passed, 0 failed` (confirmed in latest run)
- Safe-DOM + TS stripping gate (`9` files incl. `scripts/bench.ts`): `SYNTAX OK & SAFE DOM`
- `npm run test:e2e`: `BLOCKED` inside restricted sandbox (run locally with Chrome/Edge)
- `REQ-04` (`@media print` PDF preview): `IMPLEMENTED — NOT VERIFIED` (button + mount verified live)

## Next Owner Step
Push the verified patch once with a descriptive commit message:
`git add . ; git commit -m "perf: batch 1D sweep, add benchmarks, fix 1000px layout and HEAD probes" ; git push origin main`
