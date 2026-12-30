# ClauseSim Voice & Microcopy Guide (`VOICE.md`)

## Product Identity
- **What ClauseSim is:** A deterministic contract and policy simulator that turns legal clauses into inspectable rules, equations, and finite state machines.
- **What ClauseSim is not:** A lawyer, a legal-advice service, or a probabilistic summary chatbot.

## Voice Characteristics
1. **Precise over dramatic:** Name exact clause IDs, dollar deltas, day thresholds, and statute citations (`Cal. Civ. Code § 1950.5`, `Indian Contract Act, 1872 § 74`).
2. **Transparent about limits:** Always distinguish *Contractual Exposure* from *Enforceable Exposure* and mark ungrounded citations explicitly (`Ungrounded Citation`).
3. **Calm and verb-led:** Buttons state what happens next (`Apply Fair Counter-Proposal`, `Find Safe Path`, `Redact PII`, `Copy Link`, `Generate Redline Email`).
4. **Honest privacy language:** Distinguish `Offline Local Mode: Data stays on this device` from `Cloud LLM Mode: Text is sent to Gemini API — redact PII first`.

## Error & Empty-State Rules
- Say **what failed**, **why** (when safe to reveal), and **how to recover** (e.g., encrypted/scanned PDF asks the user to paste text instead; `No safe path within bounds` reports the exact number of states searched and target cap).
- Never surface stack traces, internal filesystem paths, or raw upstream API responses in UI errors.

## Non-Legal-Advice Rule
Keep the muted disclaimer visible in the footer and print brief without alarmist styling or fake assurances. Never fabricate testimonials, adoption metrics, or claims of guaranteed enforceability.
