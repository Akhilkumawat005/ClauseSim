import type {
  ClauseRule,
  ContractAST,
  ContractVariable,
  ExprNode,
  StateNode,
  StateTransition,
} from '../../shared/schema.ts';
import {
  getAstDepth,
  MAX_AST_DEPTH,
  MAX_RULES,
  MAX_VARIABLES,
  verifyContractCitations,
} from './engine.ts';

export const MAX_STATES = 100;
export const MAX_TRANSITIONS = 300;

const VALID_EFFECT_DIRECTIONS = new Set(['penalty', 'fee', 'forfeiture', 'credit', 'payout']);
const VALID_VAR_TYPES = new Set(['number', 'boolean', 'enum']);
const VALID_SEVERITIES = new Set(['neutral', 'caution', 'critical']);

export function parseUntrustedJson(raw: string): unknown {
  return JSON.parse(raw, (key, value) => {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return undefined;
    }
    return value;
  });
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isValidExprNode(node: unknown, depth = 1): node is ExprNode {
  if (depth > MAX_AST_DEPTH) return false;
  if (!isRecord(node) || typeof node.kind !== 'string') return false;
  switch (node.kind) {
    case 'literal':
      if (typeof node.value === 'number') return Number.isFinite(node.value);
      return typeof node.value === 'boolean' || typeof node.value === 'string';
    case 'var':
      return typeof node.name === 'string' && node.name.length > 0 && node.name.length <= 120;
    case 'unary':
      return (
        typeof node.op === 'string' &&
        ['not', 'neg', 'abs', 'ceil', 'floor'].includes(node.op) &&
        isValidExprNode(node.arg, depth + 1)
      );
    case 'binary':
      return (
        typeof node.op === 'string' &&
        ['+', '-', '*', '/', 'min', 'max', '==', '!=', '<', '<=', '>', '>=', 'and', 'or'].includes(node.op) &&
        isValidExprNode(node.left, depth + 1) &&
        isValidExprNode(node.right, depth + 1)
      );
    case 'if':
      return (
        isValidExprNode(node.cond, depth + 1) &&
        isValidExprNode(node.then, depth + 1) &&
        isValidExprNode(node.else, depth + 1)
      );
    default:
      return false;
  }
}

export function validateContractAST(raw: unknown): ContractAST {
  if (!isRecord(raw)) throw new Error('AST root must be an object.');
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 120) {
    throw new Error('Missing or invalid contract id.');
  }
  if (typeof raw.title !== 'string' || !raw.title || raw.title.length > 200) {
    throw new Error('Missing or invalid contract title.');
  }
  if (!Array.isArray(raw.variables) || raw.variables.length === 0) {
    throw new Error('Contract AST must contain at least one variable.');
  }
  if (raw.variables.length > MAX_VARIABLES) {
    throw new Error(`Contract AST variable count exceeds MAX_VARIABLES (${MAX_VARIABLES}).`);
  }
  for (const v of raw.variables) {
    if (!isRecord(v) || typeof v.id !== 'string' || !v.id || typeof v.type !== 'string' || !VALID_VAR_TYPES.has(v.type)) {
      throw new Error('Invalid variable definition in Contract AST.');
    }
    if (v.min !== undefined && (typeof v.min !== 'number' || !Number.isFinite(v.min))) {
      throw new Error(`Invalid numeric min bound for variable ${v.id}.`);
    }
    if (v.max !== undefined && (typeof v.max !== 'number' || !Number.isFinite(v.max))) {
      throw new Error(`Invalid numeric max bound for variable ${v.id}.`);
    }
    if (v.step !== undefined && (typeof v.step !== 'number' || !Number.isFinite(v.step) || v.step <= 0)) {
      throw new Error(`Invalid numeric step for variable ${v.id}.`);
    }
  }
  if (!Array.isArray(raw.states) || raw.states.length === 0) {
    throw new Error('Contract AST must contain at least one state node.');
  }
  if (raw.states.length > MAX_STATES) {
    throw new Error(`Contract AST state count exceeds MAX_STATES (${MAX_STATES}).`);
  }
  for (const s of raw.states) {
    if (
      !isRecord(s) ||
      typeof s.id !== 'string' ||
      !s.id ||
      !isRecord(s.position) ||
      typeof s.position.x !== 'number' ||
      !Number.isFinite(s.position.x) ||
      typeof s.position.y !== 'number' ||
      !Number.isFinite(s.position.y)
    ) {
      throw new Error('Invalid state node or position in Contract AST.');
    }
  }
  if (!Array.isArray(raw.clauses) || raw.clauses.length === 0) {
    throw new Error('Contract AST must contain at least one clause rule.');
  }
  if (raw.clauses.length > MAX_RULES) {
    throw new Error(`Contract AST clause count exceeds MAX_RULES (${MAX_RULES}).`);
  }

  for (const c of raw.clauses) {
    if (!isRecord(c) || !isValidExprNode(c.conditionAST)) {
      throw new Error(`Invalid or too-deep conditionAST in clause ${isRecord(c) ? c.ref : 'unknown'}`);
    }
    if (c.severity !== undefined && (typeof c.severity !== 'string' || !VALID_SEVERITIES.has(c.severity))) {
      throw new Error(`Invalid clause severity in ${String(c.ref)}`);
    }
    getAstDepth(c.conditionAST);
    if (Array.isArray(c.effects)) {
      for (const e of c.effects) {
        if (!isRecord(e) || !isValidExprNode(e.formulaAST)) {
          throw new Error(`Invalid or too-deep formulaAST in clause ${String(c.ref)}`);
        }
        if (typeof e.direction !== 'string' || !VALID_EFFECT_DIRECTIONS.has(e.direction)) {
          throw new Error(`Invalid effect direction in clause ${String(c.ref)}`);
        }
        getAstDepth(e.formulaAST);
      }
    }
  }
  if (Array.isArray(raw.transitions)) {
    if (raw.transitions.length > MAX_TRANSITIONS) {
      throw new Error(`Contract AST transition count exceeds MAX_TRANSITIONS (${MAX_TRANSITIONS}).`);
    }
    for (const t of raw.transitions) {
      if (!isRecord(t) || !isValidExprNode(t.conditionAST)) {
        throw new Error(`Invalid transition conditionAST in ${isRecord(t) ? t.id : 'unknown'}`);
      }
      getAstDepth(t.conditionAST);
    }
  }
  return raw as unknown as ContractAST;
}

const lit = (value: number | boolean | string): ExprNode => ({ kind: 'literal', value });
const vr = (name: string): ExprNode => ({ kind: 'var', name });
const bin = (
  op: Extract<ExprNode, { kind: 'binary' }>['op'],
  left: ExprNode,
  right: ExprNode,
): ExprNode => ({
  kind: 'binary',
  op,
  left,
  right,
});

/**
 * Deterministic Legal Rule Parser (Zero-API-Key Fallback / Offline Compiler)
 * Splits raw legal text into numbered/headed clauses, extracts monetary values,
 * percentage rates, day thresholds, and exact sourceQuote + [start, end] offsets.
 */
export function compileHeuristicContract(rawText: string, title = 'Custom Compiled Contract'): ContractAST {
  const cleaned = rawText.replace(/\r\n/g, '\n').trim();
  const blocks = cleaned
    .split(/\n(?=(?:Clause|Section|Article|\d+\.\d+|\d+\.)\s)/i)
    .map((b) => b.trim())
    .filter((b) => b.length > 15);

  const chunks = blocks.length > 0 ? blocks : cleaned.split(/\n{2,}/).filter((b) => b.trim().length > 10);
  const effectiveChunks = chunks.length > 0 ? chunks : [cleaned];

  const dollarMatches = [...cleaned.matchAll(/\$\s?([\d,]+(?:\.\d{1,2})?)/g)].map((m) =>
    Number(m[1].replace(/,/g, '')),
  );
  const largestDollar = dollarMatches.length > 0 ? Math.max(...dollarMatches) : 5000;

  const variables: ContractVariable[] = [
    {
      id: 'contractBaseAmount',
      label: 'Base Monthly / Contract Value',
      description: 'Primary financial benchmark referenced by contract clauses',
      group: 'Financials',
      type: 'number',
      defaultValue: Math.min(25000, Math.max(500, largestDollar)),
      min: 500,
      max: Math.max(50000, largestDollar * 2),
      step: 250,
      unit: '$',
    },
    {
      id: 'daysEarlyTermination',
      label: 'Terminate Early (Days Remaining)',
      description: 'Days prior to term expiration party terminates',
      group: 'Timeline',
      type: 'number',
      defaultValue: 14,
      min: 0,
      max: 180,
      step: 1,
      unit: 'days',
    },
    {
      id: 'noticeDaysGiven',
      label: 'Advance Notice Given',
      description: 'Written notice days provided before cancellation or exit',
      group: 'Timeline',
      type: 'number',
      defaultValue: 20,
      min: 0,
      max: 120,
      step: 5,
      unit: 'days',
    },
    {
      id: 'daysPaymentLate',
      label: 'Payment Days Late',
      description: 'Number of days invoice or rent is past due',
      group: 'Timeline',
      type: 'number',
      defaultValue: 0,
      min: 0,
      max: 90,
      step: 1,
      unit: 'days',
    },
    {
      id: 'movedStates',
      label: 'Relocated / Changed Jurisdiction',
      description: 'Whether party moved states or changed governing jurisdiction',
      group: 'Jurisdiction',
      type: 'boolean',
      defaultValue: false,
    },
  ];

  const clauses: ClauseRule[] = [];
  const states: StateNode[] = [
    {
      id: 'custom_start',
      label: 'Agreement Active',
      subtitle: 'Normal performance state',
      type: 'start',
      clauseRef: 'Preamble',
      position: { x: 40, y: 170 },
    },
  ];
  const transitions: StateTransition[] = [];

  let yOffset = 40;
  let hasTrap = false;
  let searchPos = 0;

  effectiveChunks.slice(0, 8).forEach((chunk, idx) => {
    const foundAt = cleaned.indexOf(chunk, searchPos);
    const spanStart = foundAt >= 0 ? foundAt : 0;
    const spanEnd = foundAt >= 0 ? foundAt + chunk.length : cleaned.length;
    if (foundAt >= 0) searchPos = spanEnd;

    const headerMatch = chunk.match(
      /^((?:Clause|Section|Article)\s+[\d.]+|\d+(?:\.\d+)+)\s*[:.-]?\s*([^\n.]*)/i,
    );
    const ref = headerMatch ? headerMatch[1].trim() : `Clause ${idx + 1}.1`;
    const titleGuess = headerMatch?.[2]?.trim()
      ? headerMatch[2].trim().slice(0, 48)
      : chunk.split(/[.:]/)[0].slice(0, 48);

    const lower = chunk.toLowerCase();
    const daysMatch = chunk.match(/(\d+)\s*(?:calendar\s*)?days?/i);
    const dayThreshold = daysMatch ? Number(daysMatch[1]) : null;
    const pctMatch = chunk.match(/(\d+(?:\.\d+)?)\s*%/);
    const pctNum = pctMatch ? Number(pctMatch[1]) : null;
    const localDollar = chunk.match(/\$\s?([\d,]+(?:\.\d{1,2})?)/);
    const flatAmount = localDollar ? Number(localDollar[1].replace(/,/g, '')) : null;
    const monthsMatch = chunk.match(/(\d+)\s*months?/i);
    const monthsCount = monthsMatch ? Number(monthsMatch[1]) : null;

    let category: ClauseRule['category'] = 'general';
    let severity: ClauseRule['severity'] = 'neutral';
    let conditionAST: ExprNode = bin('>', vr('daysEarlyTermination'), lit(0));
    let conditionDisplay = 'daysEarlyTermination > 0';
    const effects: ClauseRule['effects'] = [];
    const tags: NonNullable<ClauseRule['tags']> = [];
    const obligations: string[] = [];
    const rights: string[] = [];

    if (/late|overdue|past due|interest|delinquen/i.test(lower)) {
      category = 'payment';
      severity = 'caution';
      const grace = dayThreshold ?? 0;
      conditionAST = bin('>', vr('daysPaymentLate'), lit(grace));
      conditionDisplay = `daysPaymentLate > ${grace}`;
      const formulaAST = flatAmount
        ? lit(flatAmount)
        : pctNum !== null
          ? bin('*', vr('contractBaseAmount'), bin('/', lit(pctNum), lit(100)))
          : bin('*', vr('daysPaymentLate'), lit(1));
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Late Fee / Interest`,
        direction: 'fee',
        formulaAST,
        formulaDisplay: flatAmount
          ? `$${flatAmount.toLocaleString()}`
          : pctNum !== null
            ? `contractBaseAmount * (${pctNum} / 100)`
            : 'daysPaymentLate * $1',
      });
      obligations.push(`Late fee triggered past ${grace} days`);
    } else if (/refund|credit|payout|indemnif/i.test(lower) && !/forfeit|void|penalt|fee|charge/i.test(lower)) {
      category = 'payment';
      severity = 'neutral';
      conditionAST = bin('==', vr('daysPaymentLate'), lit(0));
      conditionDisplay = 'daysPaymentLate == 0';
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Refund / Credit`,
        direction: 'credit',
        formulaAST: flatAmount ? lit(flatAmount) : vr('contractBaseAmount'),
        formulaDisplay: flatAmount ? `$${flatAmount.toLocaleString()}` : 'contractBaseAmount',
      });
      tags.push('returns_deposit');
      rights.push('Eligible for refund or credit');
    } else if (/forfeit|void|waive|disqualif/i.test(lower)) {
      category = 'liability';
      severity = 'critical';
      conditionAST = dayThreshold !== null
        ? bin('<', vr('noticeDaysGiven'), lit(dayThreshold))
        : /state|relocat|address|move/i.test(lower)
          ? bin('==', vr('movedStates'), lit(true))
          : bin('>', vr('daysEarlyTermination'), lit(0));
      conditionDisplay = dayThreshold !== null
        ? `noticeDaysGiven < ${dayThreshold}`
        : /state|relocat|address|move/i.test(lower)
          ? 'movedStates == true'
          : 'daysEarlyTermination > 0';
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Forfeiture / Coverage Void`,
        direction: 'forfeiture',
        formulaAST: flatAmount ? lit(flatAmount) : vr('contractBaseAmount'),
        formulaDisplay: flatAmount ? `$${flatAmount.toLocaleString()}` : 'contractBaseAmount forfeited',
      });
      tags.push('forfeits_deposit', 'voids_coverage');
      obligations.push('Forfeiture / void trigger active');
    } else if (/auto-?renew|renewal|notice/i.test(lower)) {
      category = 'renewal';
      severity = 'critical';
      const reqNotice = dayThreshold ?? 0;
      conditionAST = reqNotice > 0 ? bin('<', vr('noticeDaysGiven'), lit(reqNotice)) : bin('>', vr('daysEarlyTermination'), lit(0));
      conditionDisplay = reqNotice > 0 ? `noticeDaysGiven < ${reqNotice}` : 'daysEarlyTermination > 0';
      const formulaAST =
        pctNum !== null
          ? bin('*', vr('contractBaseAmount'), bin('+', lit(1), bin('/', lit(pctNum), lit(100))))
          : flatAmount
            ? lit(flatAmount)
            : vr('contractBaseAmount');
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Insufficient Notice / Renewal Lock`,
        direction: 'penalty',
        formulaAST,
        formulaDisplay:
          pctNum !== null
            ? `contractBaseAmount * (1 + ${pctNum} / 100)`
            : flatAmount
              ? `$${flatAmount.toLocaleString()}`
              : '100% contractBaseAmount lock-in',
      });
      tags.push('auto_renews', 'imposes_penalty');
      obligations.push(`Requires ${reqNotice || 'advance'} days written notice`);
    } else if (/terminat|cancel|early|break|exit/i.test(lower)) {
      category = 'termination';
      severity = 'critical';
      conditionAST = bin('>', vr('daysEarlyTermination'), lit(0));
      conditionDisplay = 'daysEarlyTermination > 0';
      const formulaAST = flatAmount
        ? lit(flatAmount)
        : monthsCount
          ? bin('*', vr('contractBaseAmount'), lit(monthsCount))
          : pctNum !== null
            ? bin('*', vr('contractBaseAmount'), bin('/', lit(pctNum), lit(100)))
            : vr('contractBaseAmount');
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Early Termination Charge`,
        direction: 'penalty',
        formulaAST,
        formulaDisplay: flatAmount
          ? `$${flatAmount.toLocaleString()}`
          : monthsCount
            ? `${monthsCount} * contractBaseAmount`
            : pctNum !== null
              ? `contractBaseAmount * (${pctNum} / 100)`
              : 'contractBaseAmount',
      });
      tags.push('imposes_penalty');
      obligations.push('Early termination fee applies');
    } else if (/deposit/i.test(lower)) {
      category = 'liability';
      severity = 'critical';
      conditionAST = dayThreshold !== null
        ? bin('<', vr('noticeDaysGiven'), lit(dayThreshold))
        : bin('>', vr('daysEarlyTermination'), lit(0));
      conditionDisplay = dayThreshold !== null
        ? `noticeDaysGiven < ${dayThreshold}`
        : 'daysEarlyTermination > 0';
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Deposit Holdback`,
        direction: 'forfeiture',
        formulaAST: flatAmount ? lit(flatAmount) : vr('contractBaseAmount'),
        formulaDisplay: flatAmount ? `$${flatAmount.toLocaleString()}` : 'contractBaseAmount forfeited',
      });
      tags.push('forfeits_deposit');
      obligations.push('Deposit holdback trigger active');
    } else if (/ip|intellectual property|copyright|work made for hire|suspend/i.test(lower)) {
      category = 'ip_data';
      severity = 'critical';
      conditionAST = bin('>', vr('daysPaymentLate'), lit(0));
      conditionDisplay = 'daysPaymentLate > 0';
      effects.push({
        id: `eff_${idx}`,
        label: `${ref} Unpaid IP / Suspension Risk`,
        direction: 'forfeiture',
        formulaAST: vr('contractBaseAmount'),
        formulaDisplay: 'contractBaseAmount exposed',
      });
      tags.push(/suspend/i.test(lower) ? 'blocks_suspension' : 'ip_transfer_unpaid');
      obligations.push('Rights/IP transferred or suspension restricted despite delinquency');
    } else {
      conditionAST = bin('>=', vr('contractBaseAmount'), lit(0));
      conditionDisplay = 'Always active general covenant';
      rights.push(`Standard obligation under ${ref}`);
    }

    const stateId = `st_${idx}`;
    const isTrap = severity === 'critical';
    if (isTrap) hasTrap = true;

    if (effects.length > 0 || isTrap) {
      states.push({
        id: stateId,
        label: titleGuess.slice(0, 26),
        subtitle: ref,
        type: isTrap ? 'trap' : severity === 'caution' ? 'warning' : 'active',
        clauseRef: ref,
        position: { x: idx % 2 === 0 ? 340 : 620, y: yOffset },
      });
      yOffset += 120;

      transitions.push({
        id: `tr_${idx}`,
        from: 'custom_start',
        to: stateId,
        label: conditionDisplay.slice(0, 32),
        clauseRef: ref,
        conditionAST,
        priority: idx + 1,
      });
    }

    clauses.push({
      id: `cl_${idx}`,
      ref,
      title: titleGuess,
      rawText: chunk,
      sourceQuote: chunk,
      sourceSpan: [spanStart, spanEnd],
      category,
      severity,
      conditionAST,
      conditionDisplay,
      effects,
      obligations,
      rights,
      tags,
    });
  });

  const creditClauses = clauses.filter((c) => c.tags?.includes('returns_deposit'));
  const forfeitClauses = clauses.filter(
    (c) => c.tags?.includes('forfeits_deposit') || c.tags?.includes('imposes_penalty'),
  );
  for (const cc of creditClauses) {
    if (forfeitClauses.length > 0) {
      cc.conflictsWithRefs = forfeitClauses.map((f) => f.ref);
      cc.overriddenByRefs = forfeitClauses.map((f) => f.ref);
    }
  }
  for (const fc of forfeitClauses) {
    if (creditClauses.length > 0) {
      fc.conflictsWithRefs = creditClauses.map((c) => c.ref);
    }
  }

  if (!hasTrap && states.length === 1) {
    states.push({
      id: 'st_clean',
      label: 'Compliant Execution',
      subtitle: 'No penalty triggers detected',
      type: 'terminal',
      clauseRef: clauses[0]?.ref,
      position: { x: 360, y: 170 },
    });
    transitions.push({
      id: 'tr_clean',
      from: 'custom_start',
      to: 'st_clean',
      label: 'contractBaseAmount >= 0',
      clauseRef: clauses[0]?.ref ?? 'Clause 1.1',
      conditionAST: bin('>=', vr('contractBaseAmount'), lit(0)),
      priority: 1,
    });
  }

  const compiled: ContractAST = {
    id: `custom-${Date.now()}`,
    title,
    subtitle: 'Compiled via Deterministic Legal AST Parser',
    category: 'custom',
    jurisdiction: 'Parsed from Document',
    compiledBy: 'heuristic-compiler',
    sourceText: cleaned,
    variables,
    states,
    transitions,
    clauses,
  };

  return verifyContractCitations(compiled);
}

/**
 * Compiles raw legal text using Gemini 4 Hydrogen (Interactions REST API v1)
 * into the strict typed ContractAST schema with strict citation grounding,
 * falling back cleanly to the deterministic legal parser if unavailable.
 */
export async function compileContractText(
  rawText: string,
  options: { title?: string; apiKey?: string; mode?: 'auto' | 'gemini' | 'heuristic' } = {},
): Promise<{ ast: ContractAST; engineUsed: string; warning?: string }> {
  const mode = options.mode ?? 'auto';
  const apiKey = options.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();

  if (mode === 'heuristic' || (!apiKey && mode === 'auto')) {
    return {
      ast: compileHeuristicContract(rawText, options.title || 'Custom Legal Agreement'),
      engineUsed: 'heuristic-compiler',
      warning:
        mode === 'gemini'
          ? 'No GEMINI_API_KEY provided; used deterministic legal AST compiler.'
          : undefined,
    };
  }

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is required when compiler mode is set to "gemini".');
  }

  const clippedText = rawText.slice(0, 12000);
  const prompt = `You are a legal-formal-methods compiler. Convert the following contract or policy text into a strict JSON ContractAST object matching this exact TypeScript structure:
- id: string (slug)
- title: string
- subtitle: string
- category: "lease" | "freelance" | "saas" | "insurance" | "custom"
- jurisdiction: string
- compiledBy: "gemini-4-hydrogen"
- variables: array of { id, label, description, group ("Timeline"|"Financials"|"Events"|"Jurisdiction"), type ("number"|"boolean"|"enum"), defaultValue, min?, max?, step?, unit?, options? }
- states: array of { id, label, subtitle, type ("start"|"active"|"warning"|"penalty"|"trap"|"deadlock"|"terminal"), clauseRef?, position: {x, y} }
- transitions: array of { id, from, to, label, clauseRef, conditionAST, priority }
- clauses: array of { id, ref, title, rawText, sourceQuote, sourceSpan: [startIndex, endIndex], category, severity ("neutral"|"caution"|"critical"), conditionAST, conditionDisplay, effects: [{ id, label, direction ("penalty"|"fee"|"forfeiture"|"credit"|"payout"), formulaAST, formulaDisplay }], obligations: string[], rights: string[], conflictsWithRefs?: string[], overriddenByRefs?: string[], tags?: string[] }

CRITICAL GROUNDING RULES:
1. Every clause MUST set "sourceQuote" to an EXACT verbatim substring of CONTRACT TEXT and "sourceSpan" to [startIndex, endIndex] such that CONTRACT_TEXT.slice(startIndex, endIndex) === sourceQuote.
2. Every numeric literal in conditionAST and formulaAST MUST appear verbatim inside that clause's sourceQuote (e.g., for 22%, express as 22 / 100 rather than 0.22).
3. Every conditionAST and formulaAST MUST be a valid ExprNode JSON object (max depth <= 32) using ONLY:
   - { "kind": "literal", "value": number | boolean | string }
   - { "kind": "var", "name": "<variable.id>" }
   - { "kind": "unary", "op": "not"|"neg"|"abs"|"ceil"|"floor", "arg": ExprNode }
   - { "kind": "binary", "op": "+"|"-"|"*"|"/"|"min"|"max"|"=="|"!="|"<"|"<="|">"|">="|"and"|"or", "left": ExprNode, "right": ExprNode }
   - { "kind": "if", "cond": ExprNode, "then": ExprNode, "else": ExprNode }

Return ONLY valid raw JSON (no markdown fences).

CONTRACT TEXT:
${clippedText}`;

  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: 'gemini-4-hydrogen',
        input: prompt,
        store: false,
      }),
    });

    if (!resp.ok) {
      throw new Error(`Gemini API HTTP ${resp.status}`);
    }

    const data = (await resp.json()) as {
      steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
    };
    const text =
      data.steps
        ?.filter((s) => s.type === 'model_output')
        .flatMap((s) => s.content ?? [])
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('') ?? '';

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Gemini output did not contain valid JSON.');
    }
    const parsed = parseUntrustedJson(jsonMatch[0]);
    const validated = validateContractAST(parsed);
    const withSource: ContractAST = {
      ...validated,
      sourceText: validated.sourceText ?? clippedText,
    };
    return {
      ast: verifyContractCitations(withSource),
      engineUsed: 'gemini-4-hydrogen',
    };
  } catch (err) {
    const fallback = compileHeuristicContract(rawText, options.title || 'Custom Legal Agreement');
    const safeReason =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'upstream request timed out'
        : err instanceof Error && /^Gemini API HTTP \d{3}$/.test(err.message)
          ? err.message
          : 'upstream response failed validation';
    return {
      ast: fallback,
      engineUsed: 'heuristic-compiler',
      warning: `Gemini compilation fell back to deterministic parser (${safeReason}).`,
    };
  }
}
