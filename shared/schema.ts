export type VariableType = 'number' | 'boolean' | 'enum';

export type JurisdictionId =
  | 'none'
  | 'california'
  | 'new_york'
  | 'eu_consumer'
  | 'india_contract_act';

export interface ContractVariable {
  id: string;
  label: string;
  description: string;
  group: 'Timeline' | 'Financials' | 'Events' | 'Jurisdiction';
  type: VariableType;
  defaultValue: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string; label: string }[];
}

export type BinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | 'min'
  | 'max'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'and'
  | 'or';

export type UnaryOp = 'not' | 'neg' | 'abs' | 'ceil' | 'floor';

export type ExprNode =
  | { kind: 'literal'; value: number | boolean | string }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: UnaryOp; arg: ExprNode }
  | { kind: 'binary'; op: BinaryOp; left: ExprNode; right: ExprNode }
  | { kind: 'if'; cond: ExprNode; then: ExprNode; else: ExprNode };

export type StateNodeType =
  | 'start'
  | 'active'
  | 'warning'
  | 'penalty'
  | 'trap'
  | 'deadlock'
  | 'terminal';

export interface StateNode {
  id: string;
  label: string;
  subtitle: string;
  type: StateNodeType;
  clauseRef?: string;
  position: { x: number; y: number };
}

export interface StateTransition {
  id: string;
  from: string;
  to: string;
  label: string;
  clauseRef: string;
  conditionAST: ExprNode;
  priority: number;
}

export interface FinancialEffectSpec {
  id: string;
  label: string;
  direction: 'penalty' | 'fee' | 'forfeiture' | 'credit' | 'payout';
  formulaAST: ExprNode;
  formulaDisplay: string;
}

export interface RedlineProposal {
  id: string;
  label: string;
  summary: string;
  proposedText: string;
  proposedConditionDisplay: string;
  proposedConditionAST: ExprNode;
  proposedEffects: FinancialEffectSpec[];
  proposedObligations?: string[];
  proposedRights?: string[];
  proposedTags?: ClauseRule['tags'];
  proposedConflictsWithRefs?: string[];
}

export interface ClauseRule {
  id: string;
  ref: string;
  title: string;
  rawText: string;
  sourceQuote?: string;
  sourceSpan?: [number, number];
  citationGrounded?: boolean;
  citationWarning?: string;
  category:
    | 'termination'
    | 'payment'
    | 'liability'
    | 'ip_data'
    | 'jurisdiction'
    | 'sla'
    | 'renewal'
    | 'general';
  severity: 'neutral' | 'caution' | 'critical';
  conditionAST: ExprNode;
  conditionDisplay: string;
  effects: FinancialEffectSpec[];
  targetStateId?: string;
  obligations: string[];
  rights: string[];
  /** Clauses whose effect is mutually exclusive or overridden when both fire */
  conflictsWithRefs?: string[];
  /** Clauses that override this clause under specific conditions */
  overriddenByRefs?: string[];
  /** Optional fair counter-proposal redline patch */
  redline?: RedlineProposal;
  /** Semantic flags for static verification */
  tags?: (
    | 'penalty_free_claim'
    | 'imposes_penalty'
    | 'forfeits_deposit'
    | 'returns_deposit'
    | 'ip_transfer_unpaid'
    | 'blocks_suspension'
    | 'auto_renews'
    | 'voids_coverage'
    | 'impossible_window'
  )[];
}

export interface TimelineEventSpec {
  id: string;
  label: string;
  clauseRef?: string;
  dayOffsetVar?: string;
  fixedDay?: number;
  requiredLeadDays?: number;
  compoundingDailyRate?: number;
  baseAmountVar?: string;
}

export interface CureWindowRule {
  id: string;
  label: string;
  clauseRef: string;
  noticeWindowDays: number;
  curePeriodDays: number;
  deliveryLeadDays: number;
  compoundingDailyRate?: number;
  baseAmountVar?: string;
}

export interface ContractAST {
  id: string;
  title: string;
  subtitle: string;
  category: 'lease' | 'freelance' | 'saas' | 'insurance' | 'custom';
  jurisdiction: string;
  compiledBy: 'built-in-ast' | 'heuristic-compiler' | 'gemini-4-hydrogen';
  sourceText?: string;
  variables: ContractVariable[];
  states: StateNode[];
  transitions: StateTransition[];
  clauses: ClauseRule[];
  timelineEvents?: TimelineEventSpec[];
  cureWindowRules?: CureWindowRule[];
}

export type InputValues = Record<string, number | boolean | string>;

export interface StatutoryRule {
  id: string;
  jurisdiction: JurisdictionId;
  citation: string;
  title: string;
  description: string;
  appliesToCategories: ContractAST['category'][];
  ruleKind:
    | 'deposit_forfeiture_void'
    | 'penalty_cap_1x'
    | 'unpaid_ip_void'
    | 'suspension_right_protected'
    | 'auto_renew_30d_cap'
    | 'coverage_cliff_void';
}

export interface StatutoryOverrideEvent {
  statuteId: string;
  jurisdiction: JurisdictionId;
  citation: string;
  title: string;
  clauseRef: string;
  originalAmount: number;
  enforceableAmount: number;
  reason: string;
}

export interface LedgerItem {
  clauseId: string;
  clauseRef: string;
  label: string;
  direction: FinancialEffectSpec['direction'];
  formulaDisplay: string;
  resolvedEquation: string;
  amount: number;
  statutoryOverride?: StatutoryOverrideEvent;
}

export interface TraceStep {
  clauseId: string;
  clauseRef: string;
  title: string;
  conditionDisplay: string;
  evaluated: boolean;
  bindings: Record<string, number | boolean | string>;
  impact: number;
  notes: string;
  redlineApplied?: boolean;
}

export interface ActiveConflict {
  clauseA: string;
  clauseB: string;
  reason: string;
}

export interface TimelineEvaluatedEvent {
  id: string;
  label: string;
  day: number;
  clauseRef?: string;
  status: 'ok' | 'warning' | 'deadlock';
  detail: string;
}

export interface TemporalDeadlock {
  id: string;
  title: string;
  clauseRef: string;
  detail: string;
}

export interface TimelineEvaluationResult {
  events: TimelineEvaluatedEvent[];
  compoundingPenalty: number;
  temporalDeadlocks: TemporalDeadlock[];
  totalSpanDays: number;
}

export interface EvaluationResult {
  inputs: InputValues;
  jurisdiction: JurisdictionId;
  activeRedlineIds: string[];
  activeClauseIds: string[];
  activeClauseRefs: string[];
  activeStateId: string;
  traversedStateIds: string[];
  activeTransitionIds: string[];
  ledger: LedgerItem[];
  totalPenaltiesAndFees: number;
  totalForfeitures: number;
  totalCreditsAndPayouts: number;
  /** Contractual net exposure (positive = user owes/loses; negative = credit/payout) */
  netFinancialExposure: number;
  contractualExposure: number;
  /** Enforceable exposure after statutory overrides */
  enforceableExposure: number;
  statutoryOverrides: StatutoryOverrideEvent[];
  activeObligations: string[];
  activeRights: string[];
  activeConflicts: ActiveConflict[];
  evalTrace: TraceStep[];
  timeline?: TimelineEvaluationResult;
}

export interface AnomalyReport {
  id: string;
  type: 'contradiction' | 'deadlock' | 'predatory_trap';
  severity: 'critical' | 'high' | 'medium';
  title: string;
  description: string;
  involvedClauseRefs: string[];
  witnessInputs: InputValues;
  impactAtWitness: number;
  explanation: string;
}

export interface AnalyzeResponse {
  contractId: string;
  anomalies: AnomalyReport[];
  statesChecked: number;
  maxExposureFound: number;
  minExposureFound: number;
}

export interface Sweep1DPoint {
  x: number;
  exposure: number;
  enforceable: number;
  activeStateId: string;
}

export interface Sweep1DResult {
  varX: { id: string; label: string; unit?: string };
  points: Sweep1DPoint[];
  minExposure: number;
  maxExposure: number;
}

export interface Sweep2DCell {
  x: number;
  y: number;
  exposure: number;
  enforceableExposure: number;
  activeStateId: string;
  isCliff: boolean;
}

export interface Sweep2DResult {
  varX: { id: string; label: string; unit?: string };
  varY: { id: string; label: string; unit?: string };
  xValues: number[];
  yValues: number[];
  grid: Sweep2DCell[];
  minExposure: number;
  maxExposure: number;
  cliffCount: number;
}

export interface SafePathChange {
  id: string;
  label: string;
  from: number | boolean | string;
  to: number | boolean | string;
}

export interface SafePathResult {
  feasible: boolean;
  targetMaxExposure: number;
  jurisdiction: JurisdictionId;
  currentExposure: number;
  bestExposure?: number;
  bestEnforceableExposure?: number;
  bestInputs?: InputValues;
  l1Distance?: number;
  changedVariables: SafePathChange[];
  statesEvaluated: number;
  message: string;
}
