import type {
  ActiveConflict,
  AnalyzeResponse,
  AnomalyReport,
  ClauseRule,
  ContractAST,
  EvaluationResult,
  ExprNode,
  InputValues,
  JurisdictionId,
  LedgerItem,
  SafePathChange,
  SafePathResult,
  Sweep1DPoint,
  Sweep1DResult,
  Sweep2DCell,
  Sweep2DResult,
  TemporalDeadlock,
  TimelineEvaluatedEvent,
  TimelineEvaluationResult,
  TraceStep,
} from '../../shared/schema.ts';
import { applyStatutoryOverrides } from '../../shared/statutes.ts';

export const MAX_AST_DEPTH = 32;
export const MAX_SWEEP_STATES = 10_000;
export const MAX_RULES = 200;
export const MAX_VARIABLES = 50;

export function assertContractLimits(contract: ContractAST): void {
  if (contract.clauses.length > MAX_RULES) {
    throw new Error(`Contract clause count (${contract.clauses.length}) exceeds MAX_RULES (${MAX_RULES}).`);
  }
  if (contract.variables.length > MAX_VARIABLES) {
    throw new Error(`Contract variable count (${contract.variables.length}) exceeds MAX_VARIABLES (${MAX_VARIABLES}).`);
  }
}

export function getAstDepth(expr: ExprNode, depth = 1): number {
  if (depth > MAX_AST_DEPTH) {
    throw new Error(`AST depth exceeded maximum cap of ${MAX_AST_DEPTH}.`);
  }
  switch (expr.kind) {
    case 'literal':
    case 'var':
      return depth;
    case 'unary':
      return getAstDepth(expr.arg, depth + 1);
    case 'binary':
      return Math.max(getAstDepth(expr.left, depth + 1), getAstDepth(expr.right, depth + 1));
    case 'if':
      return Math.max(
        getAstDepth(expr.cond, depth + 1),
        getAstDepth(expr.then, depth + 1),
        getAstDepth(expr.else, depth + 1),
      );
  }
}

export function getDefaultInputs(contract: ContractAST): InputValues {
  const inputs: InputValues = {};
  for (const v of contract.variables) {
    inputs[v.id] = v.defaultValue;
  }
  return inputs;
}

export function collectVars(expr: ExprNode, out = new Set<string>(), depth = 1): Set<string> {
  if (depth > MAX_AST_DEPTH) {
    throw new Error(`AST depth exceeded maximum cap of ${MAX_AST_DEPTH}.`);
  }
  switch (expr.kind) {
    case 'var':
      out.add(expr.name);
      break;
    case 'unary':
      collectVars(expr.arg, out, depth + 1);
      break;
    case 'binary':
      collectVars(expr.left, out, depth + 1);
      collectVars(expr.right, out, depth + 1);
      break;
    case 'if':
      collectVars(expr.cond, out, depth + 1);
      collectVars(expr.then, out, depth + 1);
      collectVars(expr.else, out, depth + 1);
      break;
    case 'literal':
      break;
  }
  return out;
}

export function collectNumericLiterals(expr: ExprNode, out = new Set<number>(), depth = 1): Set<number> {
  if (depth > MAX_AST_DEPTH) {
    throw new Error(`AST depth exceeded maximum cap of ${MAX_AST_DEPTH}.`);
  }
  switch (expr.kind) {
    case 'literal':
      if (typeof expr.value === 'number' && Number.isFinite(expr.value)) {
        out.add(expr.value);
      }
      break;
    case 'unary':
      collectNumericLiterals(expr.arg, out, depth + 1);
      break;
    case 'binary':
      collectNumericLiterals(expr.left, out, depth + 1);
      collectNumericLiterals(expr.right, out, depth + 1);
      break;
    case 'if':
      collectNumericLiterals(expr.cond, out, depth + 1);
      collectNumericLiterals(expr.then, out, depth + 1);
      collectNumericLiterals(expr.else, out, depth + 1);
      break;
    case 'var':
      break;
  }
  return out;
}

function finiteOrZero(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

function asNumber(val: number | boolean | string): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'boolean') return val ? 1 : 0;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asBool(val: number | boolean | string): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  return val.length > 0 && val !== 'false' && val !== '0';
}

export function evaluateExpr(expr: ExprNode, inputs: InputValues, depth = 1): number | boolean | string {
  if (depth > MAX_AST_DEPTH) {
    throw new Error(`AST depth exceeded maximum cap of ${MAX_AST_DEPTH}.`);
  }
  switch (expr.kind) {
    case 'literal':
      return expr.value;
    case 'var': {
      const val = inputs[expr.name];
      return val !== undefined ? val : 0;
    }
    case 'unary': {
      const v = evaluateExpr(expr.arg, inputs, depth + 1);
      switch (expr.op) {
        case 'not':
          return !asBool(v);
        case 'neg':
          return finiteOrZero(-asNumber(v));
        case 'abs':
          return finiteOrZero(Math.abs(asNumber(v)));
        case 'ceil':
          return finiteOrZero(Math.ceil(asNumber(v)));
        case 'floor':
          return finiteOrZero(Math.floor(asNumber(v)));
      }
    }
    case 'binary': {
      if (expr.op === 'and') {
        return (
          asBool(evaluateExpr(expr.left, inputs, depth + 1)) &&
          asBool(evaluateExpr(expr.right, inputs, depth + 1))
        );
      }
      if (expr.op === 'or') {
        return (
          asBool(evaluateExpr(expr.left, inputs, depth + 1)) ||
          asBool(evaluateExpr(expr.right, inputs, depth + 1))
        );
      }
      const l = evaluateExpr(expr.left, inputs, depth + 1);
      const r = evaluateExpr(expr.right, inputs, depth + 1);
      switch (expr.op) {
        case '+':
          return finiteOrZero(asNumber(l) + asNumber(r));
        case '-':
          return finiteOrZero(asNumber(l) - asNumber(r));
        case '*':
          return finiteOrZero(asNumber(l) * asNumber(r));
        case '/': {
          const denom = asNumber(r);
          if (denom === 0 || !Number.isFinite(denom)) return 0;
          return finiteOrZero(asNumber(l) / denom);
        }
        case 'min':
          return finiteOrZero(Math.min(asNumber(l), asNumber(r)));
        case 'max':
          return finiteOrZero(Math.max(asNumber(l), asNumber(r)));
        case '==':
          return l === r;
        case '!=':
          return l !== r;
        case '<':
          return asNumber(l) < asNumber(r);
        case '<=':
          return asNumber(l) <= asNumber(r);
        case '>':
          return asNumber(l) > asNumber(r);
        case '>=':
          return asNumber(l) >= asNumber(r);
      }
    }
    case 'if': {
      const cond = asBool(evaluateExpr(expr.cond, inputs, depth + 1));
      return cond
        ? evaluateExpr(expr.then, inputs, depth + 1)
        : evaluateExpr(expr.else, inputs, depth + 1);
    }
  }
}

export function renderExprWithValues(expr: ExprNode, inputs: InputValues, depth = 1): string {
  if (depth > MAX_AST_DEPTH) {
    throw new Error(`AST depth exceeded maximum cap of ${MAX_AST_DEPTH}.`);
  }
  switch (expr.kind) {
    case 'literal':
      return typeof expr.value === 'string' ? `"${expr.value}"` : String(expr.value);
    case 'var': {
      const val = inputs[expr.name];
      if (typeof val === 'number') return `${val.toLocaleString('en-US')}`;
      return String(val ?? 0);
    }
    case 'unary': {
      const inner = renderExprWithValues(expr.arg, inputs, depth + 1);
      if (expr.op === 'not') return `!(${inner})`;
      if (expr.op === 'neg') return `-${inner}`;
      return `${expr.op}(${inner})`;
    }
    case 'binary': {
      const l = renderExprWithValues(expr.left, inputs, depth + 1);
      const r = renderExprWithValues(expr.right, inputs, depth + 1);
      if (expr.op === 'min' || expr.op === 'max') {
        return `${expr.op}(${l}, ${r})`;
      }
      return `(${l} ${expr.op} ${r})`;
    }
    case 'if': {
      const c = asBool(evaluateExpr(expr.cond, inputs, depth + 1));
      return c
        ? renderExprWithValues(expr.then, inputs, depth + 1)
        : renderExprWithValues(expr.else, inputs, depth + 1);
    }
  }
}

export function normalizeInputs(contract: ContractAST, rawInputs: InputValues): InputValues {
  const merged: InputValues = getDefaultInputs(contract);
  for (const v of contract.variables) {
    const candidate = rawInputs[v.id];
    if (candidate === undefined) continue;
    if (v.type === 'number') {
      let num = typeof candidate === 'number' ? candidate : Number(candidate);
      if (!Number.isFinite(num)) num = Number(v.defaultValue);
      if (v.min !== undefined) num = Math.max(v.min, num);
      if (v.max !== undefined) num = Math.min(v.max, num);
      merged[v.id] = num;
    } else if (v.type === 'boolean') {
      merged[v.id] = Boolean(candidate);
    } else if (v.type === 'enum') {
      const str = String(candidate);
      if (!v.options || v.options.some((o) => o.value === str)) {
        merged[v.id] = str;
      }
    }
  }
  return merged;
}

/**
 * Resolves a contract with active Fair Counter-Proposal redlines applied.
 */
export function resolveContractWithRedlines(
  contract: ContractAST,
  activeRedlineIds: string[] = [],
): ContractAST {
  if (activeRedlineIds.length === 0) return contract;
  const activeSet = new Set(activeRedlineIds);
  const patchedClauses: ClauseRule[] = contract.clauses.map((c) => {
    if (!c.redline || !activeSet.has(c.redline.id)) return c;
    return {
      ...c,
      rawText: c.redline.proposedText,
      conditionAST: c.redline.proposedConditionAST,
      conditionDisplay: c.redline.proposedConditionDisplay,
      effects: c.redline.proposedEffects,
      obligations: c.redline.proposedObligations ?? c.obligations,
      rights: c.redline.proposedRights ?? c.rights,
      tags: c.redline.proposedTags ?? [],
      conflictsWithRefs: c.redline.proposedConflictsWithRefs ?? [],
      severity: c.redline.proposedEffects.length === 0 ? 'neutral' : 'caution',
    };
  });

  // Also patch matching transitions if clause redline replaced the condition
  const patchedTransitions = contract.transitions.map((t) => {
    const matchingClause = contract.clauses.find((c) => c.ref === t.clauseRef && c.redline && activeSet.has(c.redline.id));
    if (!matchingClause || !matchingClause.redline) return t;
    return {
      ...t,
      conditionAST: matchingClause.redline.proposedConditionAST,
      label: matchingClause.redline.proposedConditionDisplay.slice(0, 32),
    };
  });

  return {
    ...contract,
    clauses: patchedClauses,
    transitions: patchedTransitions,
  };
}

/**
 * Evaluates multi-step temporal sequence, daily compounding penalties, and cure-window deadlocks.
 */
export function evaluateTimeline(contract: ContractAST, inputs: InputValues): TimelineEvaluationResult | undefined {
  const specs = contract.timelineEvents ?? [];
  const cureRules = contract.cureWindowRules ?? [];
  if (specs.length === 0 && cureRules.length === 0) return undefined;

  const events: TimelineEvaluatedEvent[] = [];
  const temporalDeadlocks: TemporalDeadlock[] = [];
  let compoundingPenalty = 0;

  for (const spec of specs) {
    const day =
      spec.dayOffsetVar !== undefined
        ? asNumber(inputs[spec.dayOffsetVar] ?? 0)
        : (spec.fixedDay ?? 0);

    let status: TimelineEvaluatedEvent['status'] = 'ok';
    let detail = `Scheduled at Day ${day}`;

    if (spec.requiredLeadDays !== undefined && day < spec.requiredLeadDays) {
      status = 'warning';
      detail = `Day ${day} is ${spec.requiredLeadDays - day}d short of required ${spec.requiredLeadDays}d lead window.`;
    }

    if (spec.compoundingDailyRate && spec.compoundingDailyRate > 0 && day > 0) {
      const base = spec.baseAmountVar ? asNumber(inputs[spec.baseAmountVar] ?? 0) : 1000;
      const accrued = Math.round(base * spec.compoundingDailyRate * day * 100) / 100;
      compoundingPenalty += accrued;
      if (accrued > 0) {
        status = 'warning';
        detail = `Day ${day}: compounds at ${(spec.compoundingDailyRate * 100).toFixed(2)}%/day (+$${accrued.toLocaleString('en-US')}).`;
      }
    }

    events.push({
      id: spec.id,
      label: spec.label,
      day,
      clauseRef: spec.clauseRef,
      status,
      detail,
    });
  }

  for (const rule of cureRules) {
    const isRuleDeadlocked = rule.curePeriodDays < rule.deliveryLeadDays;
    if (isRuleDeadlocked) {
      temporalDeadlocks.push({
        id: `tdead_${rule.id}`,
        title: `Impossible Cure Window: ${rule.label}`,
        clauseRef: rule.clauseRef,
        detail: `Cure period (${rule.curePeriodDays}d) expires before mandatory notice delivery lead time (${rule.deliveryLeadDays}d) completes.`,
      });
    }
    const noticeGiven = asNumber(inputs['noticeDaysGiven'] ?? inputs['cancelNoticeDays'] ?? inputs['clientPaymentDaysLate'] ?? 0);
    if (rule.noticeWindowDays > 0 && noticeGiven > 0 && noticeGiven < rule.noticeWindowDays) {
      events.push({
        id: `cure_${rule.id}`,
        label: rule.label,
        day: noticeGiven,
        clauseRef: rule.clauseRef,
        status: isRuleDeadlocked ? 'deadlock' : 'warning',
        detail: `Notice (${noticeGiven}d) inside ${rule.noticeWindowDays}d window; cure window ${rule.curePeriodDays}d vs ${rule.deliveryLeadDays}d delivery.`,
      });
    }
  }

  events.sort((a, b) => a.day - b.day);
  const maxDay = events.length > 0 ? Math.max(...events.map((e) => e.day), 30) : 30;

  return {
    events,
    compoundingPenalty: Math.round(compoundingPenalty * 100) / 100,
    temporalDeadlocks,
    totalSpanDays: maxDay,
  };
}

/**
 * Deterministic post-compile citation verifier:
 * (a) sourceText.slice(start, end) === sourceQuote
 * (b) every numeric literal in conditionAST / formulaAST appears within sourceQuote
 */
export function verifyContractCitations(contract: ContractAST): ContractAST {
  const sourceText = contract.sourceText;
  const verifiedClauses = contract.clauses.map((clause) => {
    if (!sourceText || !clause.sourceQuote || !clause.sourceSpan) {
      return {
        ...clause,
        citationGrounded: false,
        citationWarning: 'Missing sourceQuote or character offset span.',
      };
    }

    const [start, end] = clause.sourceSpan;
    const sliced = sourceText.slice(start, end);
    if (sliced !== clause.sourceQuote) {
      return {
        ...clause,
        citationGrounded: false,
        citationWarning: `Offset mismatch: sourceText.slice(${start}, ${end}) does not match sourceQuote.`,
      };
    }

    const literals = new Set<number>();
    collectNumericLiterals(clause.conditionAST, literals);
    for (const eff of clause.effects) {
      collectNumericLiterals(eff.formulaAST, literals);
    }

    const missing: number[] = [];
    for (const num of literals) {
      // Allow 0 and 1 as neutral identity/boolean bounds, and 100 when '%' is cited
      if (num === 0 || num === 1) continue;
      if (num === 100 && clause.sourceQuote.includes('%')) continue;
      const numStr = String(num);
      const formattedStr = num.toLocaleString('en-US');
      if (!clause.sourceQuote.includes(numStr) && !clause.sourceQuote.includes(formattedStr)) {
        missing.push(num);
      }
    }

    if (missing.length > 0) {
      return {
        ...clause,
        citationGrounded: false,
        citationWarning: `Ungrounded numeric literal(s) [${missing.join(', ')}] not found in cited span [${start}..${end}].`,
      };
    }

    return {
      ...clause,
      citationGrounded: true,
      citationWarning: undefined,
    };
  });

  return {
    ...contract,
    clauses: verifiedClauses,
  };
}

export function evaluateContract(
  rawContract: ContractAST,
  rawInputs: InputValues,
  jurisdiction: JurisdictionId = 'none',
  activeRedlineIds: string[] = [],
): EvaluationResult {
  assertContractLimits(rawContract);
  const contract = resolveContractWithRedlines(rawContract, activeRedlineIds);
  const inputs = normalizeInputs(contract, rawInputs);

  const activeClauseIds: string[] = [];
  const activeClauseRefs: string[] = [];
  let ledger: LedgerItem[] = [];
  const activeObligations: string[] = [];
  const activeRights: string[] = [];
  const evalTrace: TraceStep[] = [];
  const activeRedlineSet = new Set(activeRedlineIds);

  const rawTriggered = new Set<string>();
  const refToClause = new Map(contract.clauses.map((c) => [c.ref, c]));

  for (const clause of contract.clauses) {
    getAstDepth(clause.conditionAST);
    const matched = asBool(evaluateExpr(clause.conditionAST, inputs));
    if (matched) {
      rawTriggered.add(clause.ref);
    }
  }

  let totalPenaltiesAndFees = 0;
  let totalForfeitures = 0;
  let totalCreditsAndPayouts = 0;

  for (const clause of contract.clauses) {
    const isMatched = rawTriggered.has(clause.ref);
    const overridingActive = (clause.overriddenByRefs ?? []).filter((r) => rawTriggered.has(r));

    const usedVars = collectVars(clause.conditionAST);
    for (const eff of clause.effects) {
      getAstDepth(eff.formulaAST);
      collectVars(eff.formulaAST, usedVars);
    }
    const bindings: Record<string, number | boolean | string> = {};
    for (const varName of usedVars) {
      if (inputs[varName] !== undefined) {
        bindings[varName] = inputs[varName];
      }
    }

    let clauseImpact = 0;
    const notesParts: string[] = [];
    const redlineApplied = Boolean(clause.redline && activeRedlineSet.has(clause.redline.id));
    if (redlineApplied) {
      notesParts.push('Fair Counter-Proposal redline applied');
    }

    if (isMatched) {
      activeClauseIds.push(clause.id);
      activeClauseRefs.push(clause.ref);

      if (overridingActive.length > 0) {
        notesParts.push(`Triggered, but overridden/superseded by ${overridingActive.join(', ')}`);
      } else {
        for (const obl of clause.obligations) {
          if (!activeObligations.includes(obl)) activeObligations.push(obl);
        }
        for (const right of clause.rights) {
          if (!activeRights.includes(right)) activeRights.push(right);
        }
      }

      for (const eff of clause.effects) {
        const rawAmt = asNumber(evaluateExpr(eff.formulaAST, inputs));
        const amount = Math.round(rawAmt * 100) / 100;
        if (overridingActive.length === 0) {
          if (eff.direction === 'credit' || eff.direction === 'payout') {
            totalCreditsAndPayouts += amount;
            clauseImpact -= amount;
          } else if (eff.direction === 'forfeiture') {
            totalForfeitures += amount;
            clauseImpact += amount;
          } else {
            totalPenaltiesAndFees += amount;
            clauseImpact += amount;
          }

          ledger.push({
            clauseId: clause.id,
            clauseRef: clause.ref,
            label: eff.label,
            direction: eff.direction,
            formulaDisplay: eff.formulaDisplay,
            resolvedEquation: renderExprWithValues(eff.formulaAST, inputs),
            amount,
          });
        }
      }
    }

    evalTrace.push({
      clauseId: clause.id,
      clauseRef: clause.ref,
      title: clause.title,
      conditionDisplay: clause.conditionDisplay,
      evaluated: isMatched,
      bindings,
      impact: Math.round(clauseImpact * 100) / 100,
      notes: isMatched
        ? notesParts.join('; ') || 'Clause condition satisfied and enforced.'
        : redlineApplied
          ? 'Redline applied; clause condition not triggered.'
          : 'Condition not met under current scenario.',
      redlineApplied,
    });
  }

  const activeConflicts: ActiveConflict[] = [];
  const seenPairs = new Set<string>();
  for (const ref of activeClauseRefs) {
    const clause = refToClause.get(ref);
    if (!clause) continue;
    for (const conflictRef of clause.conflictsWithRefs ?? []) {
      if (rawTriggered.has(conflictRef)) {
        const pairKey = [ref, conflictRef].sort().join('::');
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          const other = refToClause.get(conflictRef);
          activeConflicts.push({
            clauseA: ref,
            clauseB: conflictRef,
            reason: `${ref} (${clause.title}) directly conflicts with ${conflictRef} (${other?.title ?? 'Related Clause'}) under these inputs.`,
          });
        }
      }
    }
  }

  const startNode = contract.states.find((s) => s.type === 'start') ?? contract.states[0];
  const traversedStateIds: string[] = [];
  const activeTransitionIds: string[] = [];
  let activeStateId = startNode?.id ?? 'start';

  if (startNode) {
    traversedStateIds.push(startNode.id);
    const visited = new Set<string>([startNode.id]);
    let currentId = startNode.id;

    for (let step = 0; step < 20; step++) {
      const outgoing = contract.transitions
        .filter((t) => t.from === currentId)
        .sort((a, b) => a.priority - b.priority);

      const matched = outgoing.find((t) => asBool(evaluateExpr(t.conditionAST, inputs)));
      if (!matched) break;

      activeTransitionIds.push(matched.id);
      if (visited.has(matched.to)) break;
      visited.add(matched.to);
      traversedStateIds.push(matched.to);
      currentId = matched.to;
      activeStateId = currentId;
    }
  }

  const netFinancialExposure =
    Math.round((totalPenaltiesAndFees + totalForfeitures - totalCreditsAndPayouts) * 100) / 100;

  // Apply statutory overrides if jurisdiction is specified
  const statutory = applyStatutoryOverrides(
    contract,
    ledger,
    contract.clauses,
    jurisdiction,
    inputs,
  );
  ledger = statutory.ledger;
  const enforceableExposure =
    Math.round((netFinancialExposure + statutory.enforceableDelta) * 100) / 100;

  const timeline = evaluateTimeline(contract, inputs);

  return {
    inputs,
    jurisdiction,
    activeRedlineIds,
    activeClauseIds,
    activeClauseRefs,
    activeStateId,
    traversedStateIds,
    activeTransitionIds,
    ledger,
    totalPenaltiesAndFees: Math.round(totalPenaltiesAndFees * 100) / 100,
    totalForfeitures: Math.round(totalForfeitures * 100) / 100,
    totalCreditsAndPayouts: Math.round(totalCreditsAndPayouts * 100) / 100,
    netFinancialExposure,
    contractualExposure: netFinancialExposure,
    enforceableExposure,
    statutoryOverrides: statutory.statutoryOverrides,
    activeObligations,
    activeRights,
    activeConflicts,
    evalTrace,
    timeline,
  };
}

function buildCandidateValuesMap(contract: ContractAST): Map<string, (number | boolean | string)[]> {
  const astThresholds = new Set<number>();
  for (const c of contract.clauses) {
    collectNumericLiterals(c.conditionAST, astThresholds);
  }
  for (const t of contract.transitions) {
    collectNumericLiterals(t.conditionAST, astThresholds);
  }

  const candidateValues = new Map<string, (number | boolean | string)[]>();
  for (const v of contract.variables) {
    if (v.type === 'boolean') {
      candidateValues.set(v.id, [false, true]);
    } else if (v.type === 'enum') {
      candidateValues.set(
        v.id,
        (v.options ?? []).map((o) => o.value),
      );
    } else {
      const min = v.min ?? 0;
      const max = v.max ?? 100;
      const step = v.step ?? 1;
      const vals = new Set<number>([min, max, Number(v.defaultValue)]);
      const mid = Math.round((min + max) / 2);
      vals.add(mid);
      for (const lit of astThresholds) {
        if (lit >= min && lit <= max) {
          vals.add(lit);
          if (lit - step >= min) vals.add(lit - step);
          if (lit + step <= max) vals.add(lit + step);
        }
      }
      candidateValues.set(
        v.id,
        Array.from(vals).sort((a, b) => a - b),
      );
    }
  }
  return candidateValues;
}

/**
 * Deterministic Bounded Model Checker & Static Anomaly Detector
 * Strictly capped at MAX_SWEEP_STATES (10,000).
 */
export function analyzeContract(
  rawContract: ContractAST,
  jurisdiction: JurisdictionId = 'none',
  activeRedlineIds: string[] = [],
): AnalyzeResponse {
  assertContractLimits(rawContract);
  const contract = resolveContractWithRedlines(rawContract, activeRedlineIds);
  const anomalies: AnomalyReport[] = [];
  const defaults = getDefaultInputs(contract);
  const candidateValues = buildCandidateValuesMap(contract);

  const scenarios: InputValues[] = [defaults];
  const seenKeys = new Set<string>([JSON.stringify(defaults)]);
  const pushScenario = (inp: InputValues) => {
    if (scenarios.length >= MAX_SWEEP_STATES) return;
    const key = JSON.stringify(inp);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      scenarios.push(inp);
    }
  };

  for (const v of contract.variables) {
    for (const val of candidateValues.get(v.id) ?? []) {
      pushScenario({ ...defaults, [v.id]: val });
    }
  }

  const vars = contract.variables;
  for (let i = 0; i < vars.length; i++) {
    const valsA = candidateValues.get(vars[i].id) ?? [];
    for (let j = i + 1; j < vars.length; j++) {
      const valsB = candidateValues.get(vars[j].id) ?? [];
      for (const a of valsA.slice(0, 6)) {
        for (const b of valsB.slice(0, 6)) {
          if (scenarios.length >= Math.min(1200, MAX_SWEEP_STATES)) break;
          pushScenario({ ...defaults, [vars[i].id]: a, [vars[j].id]: b });
        }
      }
    }
  }

  const triggerVars = vars.filter((v) => v.group !== 'Financials').slice(0, 4);
  if (triggerVars.length >= 3) {
    const v0 = candidateValues.get(triggerVars[0].id)?.slice(0, 4) ?? [];
    const v1 = candidateValues.get(triggerVars[1].id)?.slice(0, 4) ?? [];
    const v2 = candidateValues.get(triggerVars[2].id)?.slice(0, 4) ?? [];
    for (const a of v0) {
      for (const b of v1) {
        for (const c of v2) {
          if (scenarios.length >= Math.min(1600, MAX_SWEEP_STATES)) break;
          pushScenario({
            ...defaults,
            [triggerVars[0].id]: a,
            [triggerVars[1].id]: b,
            [triggerVars[2].id]: c,
          });
        }
      }
    }
  }

  let maxExposureFound = -Infinity;
  let minExposureFound = Infinity;
  const satisfiedClauses = new Set<string>();
  const conflictWitnesses = new Map<string, { conflict: ActiveConflict; evalRes: EvaluationResult }>();
  const deadlockNodeWitnesses = new Map<string, EvaluationResult>();
  const tagWitnesses = new Map<string, { clauseRef: string; evalRes: EvaluationResult }>();

  for (const sc of scenarios) {
    const res = evaluateContract(contract, sc, jurisdiction);
    if (res.enforceableExposure > maxExposureFound) maxExposureFound = res.enforceableExposure;
    if (res.enforceableExposure < minExposureFound) minExposureFound = res.enforceableExposure;

    for (const ref of res.activeClauseRefs) satisfiedClauses.add(ref);

    for (const conflict of res.activeConflicts) {
      const key = [conflict.clauseA, conflict.clauseB].sort().join('::');
      if (!conflictWitnesses.has(key)) {
        conflictWitnesses.set(key, { conflict, evalRes: res });
      }
    }

    const landedState = contract.states.find((s) => s.id === res.activeStateId);
    if (landedState?.type === 'deadlock' && !deadlockNodeWitnesses.has(landedState.id)) {
      deadlockNodeWitnesses.set(landedState.id, res);
    }

    for (const clause of contract.clauses) {
      if (res.activeClauseRefs.includes(clause.ref)) {
        for (const tag of clause.tags ?? []) {
          const tKey = `${clause.ref}::${tag}`;
          if (!tagWitnesses.has(tKey)) {
            tagWitnesses.set(tKey, { clauseRef: clause.ref, evalRes: res });
          }
        }
      }
    }
  }

  let idx = 1;
  for (const [, { conflict, evalRes }] of conflictWitnesses) {
    anomalies.push({
      id: `anomaly-${idx++}`,
      type: 'contradiction',
      severity: 'critical',
      title: `Clause Contradiction: ${conflict.clauseA} vs ${conflict.clauseB}`,
      description: conflict.reason,
      involvedClauseRefs: [conflict.clauseA, conflict.clauseB],
      witnessInputs: evalRes.inputs,
      impactAtWitness: evalRes.enforceableExposure,
      explanation: `Under the witness scenario, both ${conflict.clauseA} and ${conflict.clauseB} evaluate to TRUE simultaneously, producing mutually incompatible legal obligations or financial outcomes.`,
    });
  }

  for (const [stateId, evalRes] of deadlockNodeWitnesses) {
    const state = contract.states.find((s) => s.id === stateId)!;
    const clause = contract.clauses.find((c) => c.ref === state.clauseRef);
    anomalies.push({
      id: `anomaly-${idx++}`,
      type: 'deadlock',
      severity: 'critical',
      title: `Operational Deadlock: ${state.label}`,
      description:
        clause?.rawText ??
        `Execution reaches state "${state.label}" with no legal exit path without breach or loss.`,
      involvedClauseRefs: state.clauseRef ? [state.clauseRef] : [],
      witnessInputs: evalRes.inputs,
      impactAtWitness: evalRes.enforceableExposure,
      explanation: `Once the state machine enters "${state.label}", outgoing remediation paths are blocked or contradictory, trapping the party in breach/forfeiture.`,
    });
  }

  // Also flag temporal cure-window deadlocks from evaluateTimeline
  const baselineTimeline = evaluateTimeline(contract, defaults);
  for (const td of baselineTimeline?.temporalDeadlocks ?? []) {
    anomalies.push({
      id: `anomaly-${idx++}`,
      type: 'deadlock',
      severity: 'critical',
      title: td.title,
      description: td.detail,
      involvedClauseRefs: [td.clauseRef],
      witnessInputs: defaults,
      impactAtWitness: evaluateContract(contract, defaults, jurisdiction).enforceableExposure,
      explanation: td.detail,
    });
  }

  for (const clause of contract.clauses) {
    if (clause.tags?.includes('impossible_window') || !satisfiedClauses.has(clause.ref)) {
      anomalies.push({
        id: `anomaly-${idx++}`,
        type: 'deadlock',
        severity: 'high',
        title: `Unsatisfiable / Impossible Clause Window (${clause.ref})`,
        description: `${clause.ref} ("${clause.title}") has condition "${clause.conditionDisplay}" which could not be satisfied across ${scenarios.length} boundary scenarios.`,
        involvedClauseRefs: [clause.ref],
        witnessInputs: defaults,
        impactAtWitness: evaluateContract(contract, defaults, jurisdiction).enforceableExposure,
        explanation: `A clause or remedy whose guard conditions are mutually unsatisfiable creates a phantom right that can never actually be exercised.`,
      });
    }
  }

  const trapTagDescriptions: Record<string, { title: string; explanation: string; severity: 'critical' | 'high' }> = {
    ip_transfer_unpaid: {
      title: 'Unpaid IP Transfer Trap',
      severity: 'critical',
      explanation:
        'Intellectual property assigns immediately upon creation rather than upon cleared payment, leaving the creator with zero IP leverage when invoices go unpaid.',
    },
    blocks_suspension: {
      title: 'Forced-Labor Dispute Lock-In',
      severity: 'critical',
      explanation:
        'Prohibits suspending deliverables even when the counterparty is severely past due, forcing continued work without payment.',
    },
    voids_coverage: {
      title: 'Total Coverage Forfeiture Cliff',
      severity: 'critical',
      explanation:
        'A minor or incidental trigger voids 100% of policy payout rather than applying a proportional adjustment or partial exclusion.',
    },
    auto_renews: {
      title: 'Silent Auto-Renewal Lock-In',
      severity: 'high',
      explanation:
        'Missing a narrow notice window automatically locks in an entire new term, often coupled with an uncapped renewal price uplift.',
    },
  };

  for (const [key, { clauseRef, evalRes }] of tagWitnesses) {
    const [, tag] = key.split('::');
    const meta = trapTagDescriptions[tag];
    if (!meta) continue;
    const clause = contract.clauses.find((c) => c.ref === clauseRef);
    anomalies.push({
      id: `anomaly-${idx++}`,
      type: 'predatory_trap',
      severity: meta.severity,
      title: `${meta.title} (${clauseRef})`,
      description: clause?.rawText ?? meta.explanation,
      involvedClauseRefs: [clauseRef],
      witnessInputs: evalRes.inputs,
      impactAtWitness: evalRes.enforceableExposure,
      explanation: meta.explanation,
    });
  }

  for (const v of contract.variables) {
    if (v.type !== 'number') continue;
    const vals = (candidateValues.get(v.id) ?? []) as number[];
    let biggestJump = 0;
    let jumpWitness: EvaluationResult | null = null;
    let prevVal: number | null = null;
    let prevExposure = 0;

    for (const val of vals) {
      const res = evaluateContract(contract, { ...defaults, [v.id]: val }, jurisdiction);
      if (prevVal !== null) {
        const jump = Math.abs(res.enforceableExposure - prevExposure);
        if (jump > biggestJump && Math.abs(val - prevVal) <= (v.step ?? 1) * 5) {
          biggestJump = jump;
          jumpWitness = res;
        }
      }
      prevVal = val;
      prevExposure = res.enforceableExposure;
    }

    if (jumpWitness && biggestJump >= 1500) {
      const alreadyCovered = anomalies.some(
        (a) =>
          a.type === 'predatory_trap' &&
          JSON.stringify(a.witnessInputs) === JSON.stringify(jumpWitness!.inputs),
      );
      if (!alreadyCovered) {
        anomalies.push({
          id: `anomaly-${idx++}`,
          type: 'predatory_trap',
          severity: biggestJump >= 3500 ? 'critical' : 'high',
          title: `Non-Linear Penalty Cliff on "${v.label}"`,
          description: `Crossing a threshold on "${v.label}" triggers an immediate $${biggestJump.toLocaleString('en-US')} financial swing (net exposure $${jumpWitness.enforceableExposure.toLocaleString('en-US')}).`,
          involvedClauseRefs: jumpWitness.activeClauseRefs,
          witnessInputs: jumpWitness.inputs,
          impactAtWitness: jumpWitness.enforceableExposure,
          explanation: `Detected by sliding "${v.label}" across AST boundary values. Small timing or parameter changes cause a sudden step-function penalty cliff rather than proportional proration.`,
        });
      }
    }
  }

  return {
    contractId: contract.id,
    anomalies,
    statesChecked: scenarios.length,
    maxExposureFound: maxExposureFound === -Infinity ? 0 : maxExposureFound,
    minExposureFound: minExposureFound === Infinity ? 0 : minExposureFound,
  };
}

/**
 * 1D Bounded Parameter Sweep for Sensitivity Curves.
 * Replaces 16 sequential /api/evaluate calls with one bounded request.
 */
export function sweep1D(
  rawContract: ContractAST,
  rawInputs: InputValues,
  varXId: string,
  requestedPoints = 16,
  jurisdiction: JurisdictionId = 'none',
  activeRedlineIds: string[] = [],
): Sweep1DResult {
  assertContractLimits(rawContract);
  const contract = resolveContractWithRedlines(rawContract, activeRedlineIds);
  const baseInputs = normalizeInputs(contract, rawInputs);
  const numericVars = contract.variables.filter((v) => v.type === 'number');
  const varX = numericVars.find((v) => v.id === varXId) ?? numericVars[0];

  if (!varX) {
    throw new Error('Contract must define at least one numeric variable for a 1D parameter sweep.');
  }

  const maxPts = Math.min(200, MAX_SWEEP_STATES);
  const safeRequested = Number.isFinite(requestedPoints) ? Math.floor(requestedPoints) : 16;
  const count = Math.max(2, Math.min(safeRequested, maxPts));
  const minVal = varX.min ?? 0;
  const maxVal = varX.max ?? 100;

  const points: Sweep1DPoint[] = [];
  let minExposure = Infinity;
  let maxExposure = -Infinity;

  for (let i = 0; i < count; i++) {
    const xVal = maxVal <= minVal ? minVal : Math.round(minVal + ((maxVal - minVal) * i) / (count - 1));
    const res = evaluateContract(contract, { ...baseInputs, [varX.id]: xVal }, jurisdiction);
    if (res.enforceableExposure < minExposure) minExposure = res.enforceableExposure;
    if (res.enforceableExposure > maxExposure) maxExposure = res.enforceableExposure;
    points.push({
      x: xVal,
      exposure: res.contractualExposure,
      enforceable: res.enforceableExposure,
      activeStateId: res.activeStateId,
    });
  }

  return {
    varX: { id: varX.id, label: varX.label, unit: varX.unit },
    points,
    minExposure: minExposure === Infinity ? 0 : minExposure,
    maxExposure: maxExposure === -Infinity ? 0 : maxExposure,
  };
}

/**
 * 2D Bounded Parameter Sweep for Penalty Cliff Heatmaps
 * Safely caps gridSize so total states evaluated <= MAX_SWEEP_STATES.
 */
export function sweep2D(
  rawContract: ContractAST,
  rawInputs: InputValues,
  varXId: string,
  varYId: string,
  requestedGridSize = 12,
  jurisdiction: JurisdictionId = 'none',
  activeRedlineIds: string[] = [],
): Sweep2DResult {
  assertContractLimits(rawContract);
  const contract = resolveContractWithRedlines(rawContract, activeRedlineIds);
  const baseInputs = normalizeInputs(contract, rawInputs);
  const numericVars = contract.variables.filter((v) => v.type === 'number');
  const varX = numericVars.find((v) => v.id === varXId) ?? numericVars[0];
  const varY = numericVars.find((v) => v.id === varYId) ?? numericVars[1] ?? numericVars[0];

  if (!varX || !varY) {
    throw new Error('Contract must define numeric variables for a 2D parameter sweep.');
  }

  const maxGrid = Math.floor(Math.sqrt(MAX_SWEEP_STATES));
  const gridSize = Math.max(4, Math.min(requestedGridSize, maxGrid));

  const sampleAxis = (minVal: number, maxVal: number, step: number): number[] => {
    const out: number[] = [];
    if (maxVal <= minVal) return [minVal];
    for (let i = 0; i < gridSize; i++) {
      const raw = minVal + ((maxVal - minVal) * i) / (gridSize - 1);
      const snapped = Math.round(raw / step) * step;
      out.push(Math.min(maxVal, Math.max(minVal, Math.round(snapped * 100) / 100)));
    }
    return out;
  };

  const xValues = sampleAxis(varX.min ?? 0, varX.max ?? 100, varX.step ?? 1);
  const yValues = sampleAxis(varY.min ?? 0, varY.max ?? 100, varY.step ?? 1);

  const rawCells: Sweep2DCell[] = [];
  let minExposure = Infinity;
  let maxExposure = -Infinity;

  for (let yi = 0; yi < yValues.length; yi++) {
    for (let xi = 0; xi < xValues.length; xi++) {
      const sc: InputValues = {
        ...baseInputs,
        [varX.id]: xValues[xi],
        [varY.id]: yValues[yi],
      };
      const res = evaluateContract(contract, sc, jurisdiction);
      const exp = res.enforceableExposure;
      if (exp < minExposure) minExposure = exp;
      if (exp > maxExposure) maxExposure = exp;
      rawCells.push({
        x: xValues[xi],
        y: yValues[yi],
        exposure: res.contractualExposure,
        enforceableExposure: exp,
        activeStateId: res.activeStateId,
        isCliff: false,
      });
    }
  }

  const span = Math.max(1000, maxExposure - minExposure);
  const cliffThreshold = Math.max(1200, span * 0.25);
  let cliffCount = 0;

  for (let yi = 0; yi < yValues.length; yi++) {
    for (let xi = 0; xi < xValues.length; xi++) {
      const idx = yi * xValues.length + xi;
      const curr = rawCells[idx].enforceableExposure;
      const leftDiff = xi > 0 ? Math.abs(curr - rawCells[idx - 1].enforceableExposure) : 0;
      const downDiff = yi > 0 ? Math.abs(curr - rawCells[idx - xValues.length].enforceableExposure) : 0;
      if (leftDiff >= cliffThreshold || downDiff >= cliffThreshold) {
        rawCells[idx].isCliff = true;
        cliffCount++;
      }
    }
  }

  return {
    varX: { id: varX.id, label: varX.label, unit: varX.unit },
    varY: { id: varY.id, label: varY.label, unit: varY.unit },
    xValues,
    yValues,
    grid: rawCells,
    minExposure: minExposure === Infinity ? 0 : minExposure,
    maxExposure: maxExposure === -Infinity ? 0 : maxExposure,
    cliffCount,
  };
}

/**
 * Goal-Seek "Safe Path Finder":
 * Searches bounded candidate states (capped <= MAX_SWEEP_STATES) for the configuration
 * with enforceableExposure <= maxExposure that minimizes normalized L1 distance from currentInputs.
 */
export function findSafePath(
  rawContract: ContractAST,
  rawCurrentInputs: InputValues,
  targetMaxExposure: number,
  jurisdiction: JurisdictionId = 'none',
  activeRedlineIds: string[] = [],
): SafePathResult {
  assertContractLimits(rawContract);
  const contract = resolveContractWithRedlines(rawContract, activeRedlineIds);
  const currentInputs = normalizeInputs(contract, rawCurrentInputs);
  const currentEval = evaluateContract(contract, currentInputs, jurisdiction);

  if (currentEval.enforceableExposure <= targetMaxExposure) {
    return {
      feasible: true,
      targetMaxExposure,
      jurisdiction,
      currentExposure: currentEval.enforceableExposure,
      bestExposure: currentEval.contractualExposure,
      bestEnforceableExposure: currentEval.enforceableExposure,
      bestInputs: currentInputs,
      l1Distance: 0,
      changedVariables: [],
      statesEvaluated: 1,
      message: 'Current inputs already satisfy your target exposure cap.',
    };
  }

  const candidateValues = buildCandidateValuesMap(contract);
  const candidates: InputValues[] = [];
  const seen = new Set<string>();

  const pushCand = (inp: InputValues) => {
    if (candidates.length >= MAX_SWEEP_STATES) return;
    const key = JSON.stringify(inp);
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(inp);
    }
  };

  // 1-variable changes
  for (const v of contract.variables) {
    for (const val of candidateValues.get(v.id) ?? []) {
      pushCand({ ...currentInputs, [v.id]: val });
    }
  }

  // 2-variable changes
  const vars = contract.variables;
  for (let i = 0; i < vars.length; i++) {
    const valsA = candidateValues.get(vars[i].id) ?? [];
    for (let j = i + 1; j < vars.length; j++) {
      const valsB = candidateValues.get(vars[j].id) ?? [];
      for (const a of valsA) {
        for (const b of valsB) {
          if (candidates.length >= 3500) break;
          pushCand({ ...currentInputs, [vars[i].id]: a, [vars[j].id]: b });
        }
      }
    }
  }

  // 3-variable non-financial changes
  const nonFin = vars.filter((v) => v.group !== 'Financials').slice(0, 4);
  if (nonFin.length >= 3) {
    for (const a of (candidateValues.get(nonFin[0].id) ?? []).slice(0, 5)) {
      for (const b of (candidateValues.get(nonFin[1].id) ?? []).slice(0, 5)) {
        for (const c of (candidateValues.get(nonFin[2].id) ?? []).slice(0, 5)) {
          if (candidates.length >= Math.min(6000, MAX_SWEEP_STATES)) break;
          pushCand({ ...currentInputs, [nonFin[0].id]: a, [nonFin[1].id]: b, [nonFin[2].id]: c });
        }
      }
    }
  }

  const computeNormalizedL1 = (cand: InputValues): number => {
    let dist = 0;
    for (const v of contract.variables) {
      const a = currentInputs[v.id];
      const b = cand[v.id];
      if (a === b) continue;
      if (v.type === 'number') {
        const range = Math.max(1, (v.max ?? 100) - (v.min ?? 0));
        dist += Math.abs(Number(b) - Number(a)) / range;
      } else {
        dist += 1;
      }
    }
    return Math.round(dist * 10000) / 10000;
  };

  let bestInputs: InputValues | null = null;
  let bestDist = Infinity;
  let bestEval: EvaluationResult | null = null;

  for (const cand of candidates) {
    const res = evaluateContract(contract, cand, jurisdiction);
    if (res.enforceableExposure <= targetMaxExposure) {
      const dist = computeNormalizedL1(cand);
      if (
        dist < bestDist ||
        (dist === bestDist && bestEval && res.enforceableExposure < bestEval.enforceableExposure)
      ) {
        bestDist = dist;
        bestInputs = cand;
        bestEval = res;
      }
    }
  }

  if (!bestInputs || !bestEval) {
    return {
      feasible: false,
      targetMaxExposure,
      jurisdiction,
      currentExposure: currentEval.enforceableExposure,
      changedVariables: [],
      statesEvaluated: candidates.length,
      message: `No safe path within bounds: searched ${candidates.length} candidate states and none achieved exposure <= $${targetMaxExposure.toLocaleString('en-US')}.`,
    };
  }

  const changedVariables: SafePathChange[] = [];
  for (const v of contract.variables) {
    if (currentInputs[v.id] !== bestInputs[v.id]) {
      changedVariables.push({
        id: v.id,
        label: v.label,
        from: currentInputs[v.id],
        to: bestInputs[v.id],
      });
    }
  }

  return {
    feasible: true,
    targetMaxExposure,
    jurisdiction,
    currentExposure: currentEval.enforceableExposure,
    bestExposure: bestEval.contractualExposure,
    bestEnforceableExposure: bestEval.enforceableExposure,
    bestInputs,
    l1Distance: bestDist,
    changedVariables,
    statesEvaluated: candidates.length,
    message: `Found minimum-change safe configuration (${changedVariables.length} adjustment${changedVariables.length === 1 ? '' : 's'}) bringing enforceable exposure to $${bestEval.enforceableExposure.toLocaleString('en-US')}.`,
  };
}
