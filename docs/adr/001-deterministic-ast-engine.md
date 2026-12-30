# ADR 001: Zero-Dependency Deterministic Rule-AST Engine on Node.js v24

## Status
Accepted (2026-12-30)

## Context
ClauseSim compiles legal and policy text into executable rules, runs real-time What-If simulations, sweeps 2D parameter grids, and detects logical contradictions, deadlocks, and penalty cliffs. Evaluating arbitrary legal math via LLM prose or `eval()` creates unacceptable hallucination and code-execution risks, while heavy frontend/backend npm dependency trees introduce supply-chain surface and build complexity.

## Decision
1. **Strict Typed `ExprNode` AST (`shared/schema.ts`):** Represent all clause guards, FSM transition conditions, and financial formulas as a closed AST (`literal`, `var`, `unary`, `binary`, `if`) evaluated by a pure recursive interpreter (`server/src/engine.ts`) bounded by `MAX_AST_DEPTH = 32`, `MAX_RULES = 200`, `MAX_VARIABLES = 50`, and `MAX_SWEEP_STATES = 10_000`.
2. **Dual-Mode Compilation (`server/src/compiler.ts`):** Default to an offline deterministic heuristic legal parser (`compileHeuristicContract`) and support optional **Gemini 4 Hydrogen** extraction validated through `validateContractAST` and character-offset `verifyContractCitations`.
3. **Zero External Dependencies:** Rely directly on Node.js v24 native TypeScript stripping (`node:module` `stripTypeScriptTypes`), `node:http`, `node:test`, and native browser DOM/SVG/DecompressionStream APIs.

## Consequences
- **Positive:** Zero `node_modules` supply-chain risk; mathematical determinism; instant startup; offline capability; strict CSP (`default-src 'self'`, `style-src 'self'`).
- **Trade-off:** Complex multi-document legal semantics outside the closed AST schema must be expressed through `ExprNode` primitives or extended explicitly in `shared/schema.ts`.
