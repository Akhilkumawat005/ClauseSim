# ClauseSim Design System (`DESIGN.md`)

Grounded directly in `client/src/styles.css` (zero external font/CSS CDNs; preserves `style-src 'self'`).

## Color Tokens (`:root` in `client/src/styles.css`)
| Role | Token | Value |
|---|---|---|
| Canvas background | `--bg-root` | `#090d16` |
| Sidebar / header surface | `--bg-panel` | `#0f1623` |
| Elevated card surface | `--bg-card` | `#151e2e` |
| Card hover surface | `--bg-card-hover` | `#1a2538` |
| Input background | `--bg-input` | `#0b111c` |
| Hairline border | `--border` | `rgba(148, 163, 184, 0.14)` |
| Strong border | `--border-strong` | `rgba(148, 163, 184, 0.26)` |
| Primary text | `--text-primary` | `#f1f5f9` |
| Secondary text | `--text-secondary` | `#94a3b8` |
| Muted text | `--text-muted` | `#64748b` |
| Active path / primary CTA | `--accent` | `#38bdf8` |
| Positive / statutory shield / offline badge | `--emerald` | `#10b981` |
| Warning / blast radius / cloud notice | `--amber` | `#f59e0b` |
| Triggered trap / contradiction / error | `--crimson` | `#ef4444` |
| Secondary highlight | `--violet` | `#a855f7` |

## Typography
- **UI stack (`--font-sans`):** `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` (base `12.5px`, line-height `1.45`).
- **Numeric & code stack (`--font-mono`):** `ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace` with `font-variant-numeric: tabular-nums` (`.tabular`) for all currency amounts, slider values, badges, and equations.

## Layout & Interaction Grammar
- **Single-row command header (`50px`):** Brand + Contract/Jurisdiction selectors (left), unified telemetry pill (center), Copy Link / Compare / Actions menu / `+ Compile Contract` (right).
- **3-pane workbench:** Left controls & KPI exposure card, center FSM canvas (`55–60%` vertical share) + docked alert/blast-radius strips + 3-tab analytics dock, right clause/AST inspector with wrapped binding chips and scrollable fixed-height AST JSON viewer.
- **Persistent muted footer (`26px`):** Slim `Not Legal Advice` notice (`#0b101b`).
- **Keyboard shortcuts:** `Esc` closes modals/dropdowns or clears Blast Radius; `0` fits the state graph when focus is outside form inputs.

## Accessibility & Print Status
- **Implemented:** `:focus-visible` outlines, `@media (prefers-reduced-motion: reduce)`, `role="dialog"` + `aria-modal="true"` + `aria-label` on modals, `role="button"` + `tabindex="0"` + `Enter`/`Space` activation on `.state-node` and `.clause-card`, and `@media print` Legal Risk Brief.
- **Not yet verified in live browser:** Full WCAG 2.2 AA contrast/screen-reader audit and rendered `@media print` output (tracked as `IMPLEMENTED — NOT VERIFIED` / `BLOCKED` in `feature_list.json`).
