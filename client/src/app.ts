import type {
  AnalyzeResponse,
  ContractAST,
  ContractVariable,
  EvaluationResult,
  ExprNode,
  InputValues,
  JurisdictionId,
  SafePathResult,
  Sweep2DResult,
} from '/shared/schema.ts';
import { JURISDICTIONS } from '/shared/statutes.ts';
import { clearEl, el, svgEl } from './dom.ts';
import { StateGraphCanvas, type BlastRadiusState } from './graph.ts';
import { extractContractFromFile } from './pdfExtractor.ts';

interface LoadedContract {
  contract: ContractAST;
  analysis: AnalyzeResponse;
  defaultEval: EvaluationResult;
}

interface QuickScenario {
  id: string;
  label: string;
  inputs: InputValues;
}

const SAMPLE_UNFAIR_CONTRACT = `Clause 2.1 Late Payment Fee: Any payment received more than 7 days past the due date incurs a $350 administrative penalty plus 5% of the contract value.
Clause 4.2 Early Termination: Terminating prior to completion imposes a 2 months liquidated damages fee.
Clause 6.5 Silent Auto-Renewal: Agreement automatically renews for 12 months with a 18% uplift unless written notice is received at least 60 days prior.
Clause 9.1 Deposit Return: Provider shall refund the $2,500 security retainer within 14 days of termination.
Clause 11.8 Relocation & Notice Forfeiture: Moving states or giving fewer than 45 days notice forfeits the entire $2,500 retainer and overrides Clause 9.1.`;

function getQuickScenarios(contract: ContractAST): QuickScenario[] {
  if (contract.id === 'residential-lease') {
    return [
      {
        id: 'lease_clean',
        label: 'Clean Exit',
        inputs: {
          monthlyRent: 2800,
          securityDeposit: 2800,
          daysEarlyTermination: 0,
          noticeDaysGiven: 60,
          rentPaidDaysLate: 0,
          relocationReason: 'none',
        },
      },
      {
        id: 'lease_trap',
        label: 'Clause 4.2 + 11.8 Trap',
        inputs: {
          monthlyRent: 2800,
          securityDeposit: 2800,
          daysEarlyTermination: 14,
          noticeDaysGiven: 20,
          rentPaidDaysLate: 0,
          relocationReason: 'none',
        },
      },
      {
        id: 'lease_scra',
        label: 'SCRA Military Waiver',
        inputs: {
          monthlyRent: 2800,
          securityDeposit: 2800,
          daysEarlyTermination: 14,
          noticeDaysGiven: 10,
          rentPaidDaysLate: 0,
          relocationReason: 'military_scra',
        },
      },
    ];
  }
  if (contract.id === 'freelance-msa') {
    return [
      {
        id: 'msa_clean',
        label: 'Paid On Time',
        inputs: {
          invoiceAmount: 8500,
          clientPaymentDaysLate: 0,
          scopeCreepPercent: 0,
          workSuspended: false,
          terminatedEarly: false,
        },
      },
      {
        id: 'msa_trap',
        label: '45d Late + Suspended',
        inputs: {
          invoiceAmount: 8500,
          clientPaymentDaysLate: 45,
          scopeCreepPercent: 20,
          workSuspended: true,
          terminatedEarly: false,
        },
      },
      {
        id: 'msa_kill',
        label: 'Early Kill Fee',
        inputs: {
          invoiceAmount: 8500,
          clientPaymentDaysLate: 0,
          scopeCreepPercent: 0,
          workSuspended: false,
          terminatedEarly: true,
        },
      },
    ];
  }
  if (contract.id === 'saas-enterprise') {
    return [
      {
        id: 'saas_clean',
        label: '90d Notice Exit',
        inputs: {
          annualContractValue: 24000,
          cancelNoticeDays: 90,
          usageOveragePercent: 0,
          downtimeHours: 0,
          invoiceDaysPastDue: 0,
          requestDataExport: false,
        },
      },
      {
        id: 'saas_renew',
        label: '45d Auto-Renew Trap',
        inputs: {
          annualContractValue: 24000,
          cancelNoticeDays: 45,
          usageOveragePercent: 10,
          downtimeHours: 12,
          invoiceDaysPastDue: 0,
          requestDataExport: true,
        },
      },
      {
        id: 'saas_export',
        label: 'Export Purge Deadlock',
        inputs: {
          annualContractValue: 24000,
          cancelNoticeDays: 95,
          usageOveragePercent: 0,
          downtimeHours: 0,
          invoiceDaysPastDue: 0,
          requestDataExport: true,
        },
      },
    ];
  }
  if (contract.id === 'insurance-policy') {
    return [
      {
        id: 'ins_clean',
        label: 'Covered Claim',
        inputs: {
          claimAmount: 14000,
          deductible: 1000,
          daysToReport: 3,
          movedStates: false,
          addressUpdatedWithin14Days: false,
          rideshareAppActive: false,
        },
      },
      {
        id: 'ins_move',
        label: 'Moved States Trap',
        inputs: {
          claimAmount: 14000,
          deductible: 1000,
          daysToReport: 3,
          movedStates: true,
          addressUpdatedWithin14Days: false,
          rideshareAppActive: false,
        },
      },
      {
        id: 'ins_gig',
        label: 'Gig-App Exclusion',
        inputs: {
          claimAmount: 14000,
          deductible: 1000,
          daysToReport: 2,
          movedStates: false,
          addressUpdatedWithin14Days: true,
          rideshareAppActive: true,
        },
      },
    ];
  }

  // Fallback quick scenarios for custom compiled contracts
  const baseDefaults: InputValues = {};
  const zeroRisk: InputValues = {};
  const highRisk: InputValues = {};
  for (const v of contract.variables) {
    baseDefaults[v.id] = v.defaultValue;
    if (v.type === 'number') {
      zeroRisk[v.id] = v.id.toLowerCase().includes('notice') ? (v.max ?? 90) : (v.min ?? 0);
      highRisk[v.id] = v.id.toLowerCase().includes('notice') ? (v.min ?? 0) : (v.max ?? 90);
    } else if (v.type === 'boolean') {
      zeroRisk[v.id] = false;
      highRisk[v.id] = true;
    } else {
      zeroRisk[v.id] = v.defaultValue;
      highRisk[v.id] = v.defaultValue;
    }
  }
  return [
    { id: 'cust_base', label: 'Baseline', inputs: baseDefaults },
    { id: 'cust_safe', label: 'Low-Risk Bounds', inputs: zeroRisk },
    { id: 'cust_max', label: 'Stress Test', inputs: highRisk },
  ];
}

function collectExprVars(expr: ExprNode, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 32) return out;
  switch (expr.kind) {
    case 'var':
      out.add(expr.name);
      break;
    case 'unary':
      collectExprVars(expr.arg, out, depth + 1);
      break;
    case 'binary':
      collectExprVars(expr.left, out, depth + 1);
      collectExprVars(expr.right, out, depth + 1);
      break;
    case 'if':
      collectExprVars(expr.cond, out, depth + 1);
      collectExprVars(expr.then, out, depth + 1);
      collectExprVars(expr.else, out, depth + 1);
      break;
    case 'literal':
      break;
  }
  return out;
}

function redactPiiText(raw: string): { redacted: string; count: number } {
  let count = 0;
  let out = raw;
  const rules: Array<[RegExp, string]> = [
    [/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]'],
    [/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]'],
    [/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[REDACTED_PAN]'],
    [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED_AADHAAR]'],
    [/\b(?:\d[ -]*?){13,19}\b/g, '[REDACTED_CARD]'],
    [/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[REDACTED_PHONE]'],
  ];
  for (const [rx, replacement] of rules) {
    out = out.replace(rx, () => {
      count++;
      return replacement;
    });
  }
  return { redacted: out, count };
}

function fmtMoney(val: number): string {
  if (val === 0) return '$0';
  return val < 0
    ? `+$${Math.abs(val).toLocaleString('en-US')} Credit`
    : `$${val.toLocaleString('en-US')}`;
}

class ClauseSimApp {
  private root: HTMLElement;
  private contracts: LoadedContract[] = [];
  private activeId = '';
  private jurisdiction: JurisdictionId = 'none';
  private activeRedlineIds = new Set<string>();
  private inputs: InputValues = {};
  private evaluation: EvaluationResult | null = null;
  private baselineEvaluation: EvaluationResult | null = null;
  private baselineAnalysis: AnalyzeResponse | null = null;
  private defaultBaselineExposure = 0;
  private activeScenarioId: string | null = null;
  private selectedClauseRef: string | null = null;
  private blastRadius: BlastRadiusState | null = null;
  private apiError: string | null = null;

  // Navigation & Dock states
  private rightTab: 'document' | 'ast' = 'document';
  private rightFilter: 'all' | 'triggered' | 'conflicts' = 'all';
  private dockTab: 'cliff' | 'timeline' | 'obligations' = 'cliff';
  private actionsOpen = false;
  private linkCopied = false;
  private astJsonCopied = false;

  // Visual math panel state
  private mathMode: '1d' | '2d' = '2d';
  private mathVarX = '';
  private mathVarY = '';
  private sweep2dResult: Sweep2DResult | null = null;
  private sweep1dPoints: Array<{ x: number; exposure: number; enforceable: number }> = [];
  private heatmapHoverText = 'Hover cell for (X, Y) exposure · Click to snap sliders';

  // Safe path goal-seek state
  private goalMaxExposure = 0;
  private safePathResult: SafePathResult | null = null;

  // Modals
  private modalKind: 'none' | 'compile' | 'email' | 'compare' = 'none';
  private compiling = false;
  private compileError = '';
  private compileWarning = '';
  private autoRedactPii = true;
  private emailText = '';
  private emailCopied = false;

  // Compare modal state
  private compareLeftId = '';
  private compareRightId = '';
  private compareSharedInputs = {
    baseAmount: 2800,
    noticeDays: 20,
    daysEarly: 14,
    daysLate: 15,
    movedStates: false,
  };
  private compareResults: {
    leftEval: EvaluationResult | null;
    rightEval: EvaluationResult | null;
    leftAnalysis: AnalyzeResponse | null;
    rightAnalysis: AnalyzeResponse | null;
  } = { leftEval: null, rightEval: null, leftAnalysis: null, rightAnalysis: null };

  private graph: StateGraphCanvas | null = null;
  private evalRequestSeq = 0;
  private sweepRequestSeq = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.bindGlobalShortcuts();
    void this.init();
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (this.modalKind !== 'none') {
          this.modalKind = 'none';
          this.renderModal();
          return;
        }
        if (this.actionsOpen) {
          this.actionsOpen = false;
          this.syncActionsDropdown();
          return;
        }
        if (this.blastRadius?.active) {
          this.clearBlastRadius();
        }
      } else if (e.key === '0') {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        this.graph?.fitView();
      }
    });

    window.addEventListener('click', (e: MouseEvent) => {
      if (!this.actionsOpen) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest('#actions-dropdown-wrap')) {
        this.actionsOpen = false;
        this.syncActionsDropdown();
      }
    });
  }

  private async postJson<T>(url: string, body: unknown): Promise<T> {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
    if (!resp.ok) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  private setApiError(msg: string | null): void {
    this.apiError = msg;
    this.renderCenterDockedAlerts();
  }

  private async init(): Promise<void> {
    clearEl(this.root);
    this.root.appendChild(
      el('div', {
        styles: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: 'var(--text-secondary)',
          fontFamily: 'var(--font-mono)',
        },
        textContent: 'Booting ClauseSim Deterministic Engine...',
      }),
    );
    try {
      const res = await fetch('/api/contracts');
      if (!res.ok) throw new Error(`Failed to load contracts (${res.status})`);
      const data = (await res.json()) as { contracts: LoadedContract[] };
      this.contracts = data.contracts;
      if (this.contracts.length > 0) {
        this.compareLeftId = this.contracts[0].contract.id;
        this.compareRightId = (this.contracts[1] ?? this.contracts[0]).contract.id;
        const restored = this.readBuiltInHash();
        if (restored) {
          this.jurisdiction = restored.jurisdiction;
          this.selectContract(restored.contractId, restored.inputs);
        } else {
          this.selectContract(this.contracts[0].contract.id);
        }
      }
    } catch (err) {
      clearEl(this.root);
      this.root.appendChild(
        el(
          'div',
          {
            styles: {
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              height: '100%',
              color: '#fca5a5',
              fontFamily: 'var(--font-mono)',
            },
          },
          el('div', {
            textContent: `Unable to reach ClauseSim backend: ${err instanceof Error ? err.message : 'Network error'}`,
          }),
          el('button', {
            className: 'btn btn-primary',
            textContent: 'Retry Connection',
            onClick: () => void this.init(),
          }),
        ),
      );
    }
  }

  private readBuiltInHash(): { contractId: string; jurisdiction: JurisdictionId; inputs: InputValues } | null {
    try {
      const hash = window.location.hash.replace(/^#/, '');
      if (!hash) return null;
      const params = new URLSearchParams(hash);
      const cid = params.get('c');
      if (!cid) return null;
      const match = this.contracts.find((x) => x.contract.id === cid && x.contract.compiledBy === 'built-in-ast');
      if (!match) return null;
      const j = (params.get('j') as JurisdictionId) || 'none';
      const validJ = JURISDICTIONS.some((item) => item.id === j) ? j : 'none';
      const parsedInputs: InputValues = {};
      const rawV = params.get('v');
      if (rawV) {
        const obj = JSON.parse(rawV) as Record<string, unknown>;
        for (const v of match.contract.variables) {
          const val = obj[v.id];
          if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') {
            parsedInputs[v.id] = val;
          }
        }
      }
      return { contractId: cid, jurisdiction: validJ, inputs: parsedInputs };
    } catch {
      return null;
    }
  }

  private syncBuiltInHash(): void {
    const entry = this.getCurrent();
    if (!entry || entry.contract.compiledBy !== 'built-in-ast' || entry.contract.category === 'custom') {
      if (window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      return;
    }
    const params = new URLSearchParams();
    params.set('c', entry.contract.id);
    params.set('j', this.jurisdiction);
    params.set('v', JSON.stringify(this.inputs));
    history.replaceState(null, '', `#${params.toString()}`);
  }

  private getCurrent(): LoadedContract | undefined {
    return this.contracts.find((c) => c.contract.id === this.activeId);
  }

  private selectContract(id: string, overrideInputs?: InputValues): void {
    this.activeId = id;
    const entry = this.getCurrent();
    if (!entry) return;

    const defaults: InputValues = {};
    for (const v of entry.contract.variables) {
      defaults[v.id] = overrideInputs?.[v.id] !== undefined ? overrideInputs[v.id] : v.defaultValue;
    }
    this.inputs = defaults;
    this.activeScenarioId = null;
    this.activeRedlineIds.clear();
    this.evaluation = entry.defaultEval;
    this.baselineEvaluation = entry.defaultEval;
    this.baselineAnalysis = entry.analysis;
    this.defaultBaselineExposure = entry.defaultEval.enforceableExposure;
    this.selectedClauseRef = null;
    this.blastRadius = null;
    this.safePathResult = null;
    this.rightFilter = 'all';

    const numVars = entry.contract.variables.filter((v) => v.type === 'number');
    this.mathVarX = numVars[2]?.id ?? numVars[0]?.id ?? '';
    this.mathVarY = numVars[3]?.id ?? numVars[1]?.id ?? numVars[0]?.id ?? '';

    this.syncBuiltInHash();
    this.renderShell();
    this.updateDynamicPanels(true);
    void this.refreshAnalysisAndEval();
    void this.refreshVisualMath();
  }

  private async refreshAnalysisAndEval(): Promise<void> {
    const entry = this.getCurrent();
    if (!entry) return;
    const redlines = Array.from(this.activeRedlineIds);

    try {
      const [ev, an, baseEv] = await Promise.all([
        this.postJson<EvaluationResult>('/api/evaluate', {
          contractId: entry.contract.id,
          inputs: this.inputs,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: redlines,
        }),
        this.postJson<AnalyzeResponse>('/api/analyze', {
          contractId: entry.contract.id,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: redlines,
        }),
        this.postJson<EvaluationResult>('/api/evaluate', {
          contractId: entry.contract.id,
          inputs: this.inputs,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: [],
        }),
      ]);

      this.apiError = null;
      this.evaluation = ev;
      entry.analysis = an;
      this.baselineEvaluation = baseEv;

      this.renderTelemetrySummary();
      this.renderAnomaliesOnly();
      this.updateDynamicPanels(false);
    } catch (err) {
      this.setApiError(err instanceof Error ? err.message : 'Evaluation request failed.');
    }
  }

  private async runEvaluation(): Promise<void> {
    const entry = this.getCurrent();
    if (!entry) return;
    const seq = ++this.evalRequestSeq;
    const redlines = Array.from(this.activeRedlineIds);

    try {
      const [evalResult, baseEval] = await Promise.all([
        this.postJson<EvaluationResult>('/api/evaluate', {
          contractId: entry.contract.id,
          inputs: this.inputs,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: redlines,
        }),
        redlines.length > 0
          ? this.postJson<EvaluationResult>('/api/evaluate', {
              contractId: entry.contract.id,
              inputs: this.inputs,
              jurisdiction: this.jurisdiction,
              activeRedlineIds: [],
            })
          : Promise.resolve(null),
      ]);

      if (seq !== this.evalRequestSeq) return;
      this.apiError = null;
      this.evaluation = evalResult;
      this.baselineEvaluation = baseEval ?? evalResult;
      this.syncBuiltInHash();
      this.updateDynamicPanels(false);
    } catch (err) {
      if (seq === this.evalRequestSeq) {
        this.setApiError(err instanceof Error ? err.message : 'Evaluation request failed.');
      }
    }
  }

  private async refreshVisualMath(): Promise<void> {
    const entry = this.getCurrent();
    if (!entry || !this.mathVarX) return;
    const seq = ++this.sweepRequestSeq;
    const redlines = Array.from(this.activeRedlineIds);

    try {
      if (this.mathMode === '2d' && this.mathVarY) {
        const data = await this.postJson<Sweep2DResult>('/api/sweep2d', {
          contractId: entry.contract.id,
          inputs: this.inputs,
          varX: this.mathVarX,
          varY: this.mathVarY,
          gridSize: 12,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: redlines,
        });
        if (seq !== this.sweepRequestSeq) return;
        this.sweep2dResult = data;
        this.renderDockBody();
      } else {
        const vDef = entry.contract.variables.find((v) => v.id === this.mathVarX);
        if (!vDef || vDef.type !== 'number') return;
        const min = vDef.min ?? 0;
        const max = vDef.max ?? 100;
        const count = 16;
        const pts: Array<{ x: number; exposure: number; enforceable: number }> = [];
        for (let i = 0; i < count; i++) {
          const xVal = Math.round(min + ((max - min) * i) / (count - 1));
          const ev = await this.postJson<EvaluationResult>('/api/evaluate', {
            contractId: entry.contract.id,
            inputs: { ...this.inputs, [vDef.id]: xVal },
            jurisdiction: this.jurisdiction,
            activeRedlineIds: redlines,
          });
          pts.push({ x: xVal, exposure: ev.contractualExposure, enforceable: ev.enforceableExposure });
        }
        if (seq !== this.sweepRequestSeq) return;
        this.sweep1dPoints = pts;
        this.renderDockBody();
      }
    } catch (err) {
      if (seq === this.sweepRequestSeq) {
        this.setApiError(err instanceof Error ? err.message : 'Parameter sweep failed.');
      }
    }
  }

  private applyWitnessInputs(witness: InputValues, focusRef?: string, scenarioId: string | null = null): void {
    this.inputs = { ...witness };
    this.activeScenarioId = scenarioId;
    this.selectedClauseRef = focusRef ?? null;
    if (focusRef) this.updateBlastRadiusForRef(focusRef);
    this.renderQuickScenarios();
    this.renderControlsOnly();
    void this.runEvaluation();
    void this.refreshVisualMath();
  }

  private updateBlastRadiusForRef(clauseRef: string): void {
    const entry = this.getCurrent();
    if (!entry) return;
    const targetClause = entry.contract.clauses.find((c) => c.ref === clauseRef);
    const upstreamSet = new Set<string>();
    if (targetClause) {
      collectExprVars(targetClause.conditionAST, upstreamSet);
      for (const eff of targetClause.effects) {
        collectExprVars(eff.formulaAST, upstreamSet);
      }
    }
    for (const tr of entry.contract.transitions) {
      if (tr.clauseRef.includes(clauseRef)) {
        collectExprVars(tr.conditionAST, upstreamSet);
      }
    }

    const relatedClauseRefs = new Set<string>([clauseRef]);
    for (const ref of targetClause?.conflictsWithRefs ?? []) relatedClauseRefs.add(ref);
    for (const ref of targetClause?.overriddenByRefs ?? []) relatedClauseRefs.add(ref);

    for (const c of entry.contract.clauses) {
      if (c.conflictsWithRefs?.includes(clauseRef) || c.overriddenByRefs?.includes(clauseRef)) {
        relatedClauseRefs.add(c.ref);
      }
      const cVars = collectExprVars(c.conditionAST);
      for (const uv of upstreamSet) {
        if (cVars.has(uv)) {
          relatedClauseRefs.add(c.ref);
          break;
        }
      }
    }

    const relatedTransitionIds = new Set<string>();
    const relatedNodeIds = new Set<string>();

    for (const s of entry.contract.states) {
      if (s.clauseRef && relatedClauseRefs.has(s.clauseRef)) {
        relatedNodeIds.add(s.id);
      }
    }
    for (const tr of entry.contract.transitions) {
      const tVars = collectExprVars(tr.conditionAST);
      const sharesVar = Array.from(upstreamSet).some((u) => tVars.has(u));
      if (
        tr.clauseRef.includes(clauseRef) ||
        sharesVar ||
        relatedNodeIds.has(tr.from) ||
        relatedNodeIds.has(tr.to)
      ) {
        relatedTransitionIds.add(tr.id);
        relatedNodeIds.add(tr.from);
        relatedNodeIds.add(tr.to);
      }
    }

    this.blastRadius = {
      active: true,
      focusLabel: clauseRef,
      upstreamVars: Array.from(upstreamSet),
      relatedNodeIds,
      relatedTransitionIds,
      relatedClauseRefs,
    };
    this.renderCenterDockedAlerts();
    this.graph?.setBlastRadius(this.blastRadius);
    this.renderRightPane();
  }

  private clearBlastRadius(): void {
    this.blastRadius = null;
    this.selectedClauseRef = null;
    this.renderCenterDockedAlerts();
    this.graph?.setBlastRadius(null);
    this.renderRightPane();
  }

  private syncActionsDropdown(): void {
    const menu = this.root.querySelector('#actions-dropdown-menu');
    if (menu) {
      (menu as HTMLElement).style.display = this.actionsOpen ? 'flex' : 'none';
    }
  }

  private renderShell(): void {
    const entry = this.getCurrent();
    if (!entry) return;
    const { contract } = entry;

    clearEl(this.root);

    // 1. Single-Row Command Header
    const contractSelect = el(
      'select',
      {
        className: 'header-select',
        id: 'contract-select',
        'aria-label': 'Select contract',
        onChange: (e: Event) => {
          this.selectContract((e.target as HTMLSelectElement).value);
        },
      },
      ...this.contracts.map((c) =>
        el('option', {
          value: c.contract.id,
          selected: c.contract.id === contract.id,
          textContent: c.contract.title,
        }),
      ),
    );

    const jurisdictionSelect = el(
      'select',
      {
        className: 'header-select',
        id: 'jurisdiction-select',
        'aria-label': 'Select statutory jurisdiction',
        onChange: (e: Event) => {
          this.jurisdiction = (e.target as HTMLSelectElement).value as JurisdictionId;
          this.syncBuiltInHash();
          void this.refreshAnalysisAndEval();
          void this.refreshVisualMath();
        },
      },
      ...JURISDICTIONS.map((j) =>
        el('option', {
          value: j.id,
          selected: j.id === this.jurisdiction,
          textContent: `Law: ${j.shortLabel}`,
        }),
      ),
    );

    const copyLinkBtn = el('button', {
      className: 'btn btn-ghost',
      id: 'btn-copy-link',
      textContent: this.linkCopied ? 'Copied!' : 'Copy Link',
      onClick: () => {
        this.syncBuiltInHash();
        void navigator.clipboard?.writeText(window.location.href);
        this.linkCopied = true;
        copyLinkBtn.textContent = 'Copied!';
        setTimeout(() => {
          this.linkCopied = false;
          copyLinkBtn.textContent = 'Copy Link';
        }, 1600);
      },
    });

    const actionsMenu = el(
      'div',
      { className: 'dropdown-menu', id: 'actions-dropdown-menu', styles: { display: 'none' } },
      el('button', {
        className: 'dropdown-item',
        id: 'btn-redline-email',
        textContent: 'Generate Redline Email',
        onClick: () => {
          this.actionsOpen = false;
          this.syncActionsDropdown();
          void this.openRedlineEmailModal();
        },
      }),
      el('button', {
        className: 'dropdown-item',
        id: 'btn-print-brief',
        textContent: 'Print / Save PDF Brief',
        onClick: () => {
          this.actionsOpen = false;
          this.syncActionsDropdown();
          this.printLegalBrief();
        },
      }),
      el('button', {
        className: 'dropdown-item',
        id: 'btn-export-audit',
        textContent: 'Export Audit JSON',
        onClick: () => {
          this.actionsOpen = false;
          this.syncActionsDropdown();
          this.exportAudit();
        },
      }),
    );

    const actionsWrap = el(
      'div',
      { className: 'dropdown-wrap', id: 'actions-dropdown-wrap' },
      el('button', {
        className: 'btn',
        id: 'btn-actions-menu',
        textContent: 'Actions / Export ▾',
        onClick: (e: Event) => {
          e.stopPropagation();
          this.actionsOpen = !this.actionsOpen;
          this.syncActionsDropdown();
        },
      }),
      actionsMenu,
    );

    const topbar = el(
      'header',
      { className: 'topbar' },
      el(
        'div',
        { className: 'topbar-left' },
        el('div', { className: 'brand-logo', textContent: 'CS' }),
        el('span', { className: 'brand-name', textContent: 'ClauseSim' }),
        contractSelect,
        jurisdictionSelect,
      ),
      el('div', { className: 'topbar-center', id: 'telemetry-slot' }),
      el(
        'div',
        { className: 'topbar-right' },
        copyLinkBtn,
        el('button', {
          className: 'btn',
          id: 'btn-compare-mode',
          textContent: 'Compare',
          onClick: () => {
            this.modalKind = 'compare';
            void this.runComparison();
            this.renderModal();
          },
        }),
        actionsWrap,
        el('button', {
          className: 'btn btn-primary',
          id: 'btn-open-compile',
          textContent: '+ Compile Contract',
          onClick: () => {
            this.modalKind = 'compile';
            this.compileError = '';
            this.compileWarning = '';
            this.renderModal();
          },
        }),
      ),
    );

    // 2. Left Pane
    const leftPane = el(
      'section',
      { className: 'pane pane-left' },
      el(
        'div',
        { className: 'pane-scroll' },
        el('div', { id: 'exposure-slot' }),
        el(
          'div',
          {},
          el(
            'div',
            { className: 'section-header' },
            el('span', { textContent: 'What-If Simulator' }),
            el('button', {
              className: 'btn btn-ghost btn-sm',
              id: 'btn-reset-inputs',
              textContent: 'Reset',
              onClick: () => {
                const defaults: InputValues = {};
                for (const v of contract.variables) defaults[v.id] = v.defaultValue;
                this.applyWitnessInputs(defaults, undefined, null);
              },
            }),
          ),
          el('div', { className: 'scenario-chips', id: 'quick-scenarios-slot' }),
          el('div', { className: 'control-card', id: 'controls-slot' }),
        ),
        this.buildSafePathCard(),
        el(
          'div',
          {},
          el(
            'div',
            { className: 'section-header' },
            el('span', { textContent: 'Itemized Formula Ledger' }),
            el('span', { className: 'tabular', textContent: 'DETERMINISTIC' }),
          ),
          el('div', { id: 'ledger-slot', styles: { display: 'flex', flexDirection: 'column', gap: '6px' } }),
        ),
        el(
          'div',
          {},
          el(
            'div',
            { className: 'section-header' },
            el('span', { textContent: 'Trap & Conflict Radar' }),
            el('span', {
              id: 'anomalies-count-label',
              className: 'tabular',
              textContent: `${entry.analysis.anomalies.length} FOUND`,
            }),
          ),
          el('div', { id: 'anomalies-slot', styles: { display: 'flex', flexDirection: 'column', gap: '7px' } }),
        ),
      ),
    );

    // 3. Center Stage (Docked Alerts + Clean Graph Canvas + 3-Tab Analytics Dock)
    const dockedAlertsSlot = el('div', { className: 'center-docked-alerts', id: 'center-docked-alerts' });
    const graphWrap = el('div', { className: 'graph-wrap', id: 'graph-container' });
    const dockSlot = el('div', { className: 'analytics-dock', id: 'analytics-dock-slot' });
    const centerPane = el('section', { className: 'pane pane-center' }, dockedAlertsSlot, graphWrap, dockSlot);

    // 4. Right Pane (Tabs + Filter Bar + Scrollable Content)
    const tabDocBtn = el('button', {
      className: `tab-btn ${this.rightTab === 'document' ? 'active' : ''}`,
      id: 'tab-doc',
      textContent: `Annotated Clauses (${contract.clauses.length})`,
      onClick: () => {
        this.rightTab = 'document';
        this.updateTabsUI();
        this.renderRightPane();
      },
    });
    const tabAstBtn = el('button', {
      className: `tab-btn ${this.rightTab === 'ast' ? 'active' : ''}`,
      id: 'tab-ast',
      textContent: 'Typed AST & Eval Trace',
      onClick: () => {
        this.rightTab = 'ast';
        this.updateTabsUI();
        this.renderRightPane();
      },
    });

    const filterBar = el('div', { className: 'filter-bar', id: 'right-filter-bar' });

    const rightPane = el(
      'section',
      { className: 'pane pane-right' },
      el('div', { className: 'tabs' }, tabDocBtn, tabAstBtn),
      filterBar,
      el('div', { className: 'pane-scroll', id: 'right-pane-slot' }),
    );

    const workbench = el('main', { className: 'workbench' }, leftPane, centerPane, rightPane);
    const modalSlot = el('div', { id: 'modal-slot' });

    this.root.appendChild(topbar);
    this.root.appendChild(workbench);
    this.root.appendChild(modalSlot);

    this.graph = new StateGraphCanvas({
      container: graphWrap,
      onSelectClauseRef: (ref: string) => {
        this.selectedClauseRef = ref;
        this.updateBlastRadiusForRef(ref);
        this.rightTab = 'document';
        this.updateTabsUI();
        this.renderRightPane();
        const target = this.root.querySelector(`[data-clause-card="${CSS.escape(ref)}"]`);
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      },
    });

    this.renderTelemetrySummary();
    this.renderQuickScenarios();
    this.renderControlsOnly();
    this.renderAnomaliesOnly();
    this.renderAnalyticsDockShell();
    this.renderRightFilterBar();
  }

  private renderTelemetrySummary(): void {
    const entry = this.getCurrent();
    const slot = this.root.querySelector('#telemetry-slot');
    if (!entry || !slot) return;
    clearEl(slot);

    const a = entry.analysis;
    const contradictions = a.anomalies.filter((x) => x.type === 'contradiction').length;
    const traps = a.anomalies.filter((x) => x.type === 'predatory_trap').length;
    const deadlocks = a.anomalies.filter((x) => x.type === 'deadlock').length;

    slot.appendChild(
      el(
        'div',
        {
          className: 'telemetry-pill',
          title: `Bounded model checker verified ${a.statesChecked} boundary combinations`,
        },
        el('span', { className: 'telemetry-item' }, el('span', { className: 'status-dot dot-crimson' }), `${contradictions} Contradictions`),
        el('span', { textContent: '·' }),
        el('span', { className: 'telemetry-item' }, el('span', { className: 'status-dot dot-amber' }), `${traps} Traps`),
        el('span', { textContent: '·' }),
        el('span', { className: 'telemetry-item' }, el('span', { className: 'status-dot dot-violet' }), `${deadlocks} Deadlocks`),
        el('span', { textContent: '·' }),
        el('span', { className: 'telemetry-item' }, el('span', { className: 'status-dot dot-emerald' }), `${a.statesChecked} States`),
      ),
    );

    const lbl = this.root.querySelector('#anomalies-count-label');
    if (lbl) lbl.textContent = `${a.anomalies.length} FOUND`;
  }

  private renderQuickScenarios(): void {
    const entry = this.getCurrent();
    const slot = this.root.querySelector('#quick-scenarios-slot');
    if (!entry || !slot) return;
    clearEl(slot);

    for (const sc of getQuickScenarios(entry.contract)) {
      slot.appendChild(
        el('button', {
          className: `chip-btn ${this.activeScenarioId === sc.id ? 'active' : ''}`,
          textContent: sc.label,
          onClick: () => {
            this.applyWitnessInputs(sc.inputs, undefined, sc.id);
          },
        }),
      );
    }
  }

  private renderCenterDockedAlerts(): void {
    const slot = this.root.querySelector('#center-docked-alerts');
    if (!slot || !this.evaluation) return;
    clearEl(slot);

    if (this.apiError) {
      slot.appendChild(
        el(
          'div',
          { className: 'error-strip', role: 'alert' },
          el('span', { textContent: `Engine Warning: ${this.apiError}` }),
          el('button', {
            className: 'btn btn-ghost btn-sm',
            textContent: 'Dismiss',
            onClick: () => this.setApiError(null),
          }),
        ),
      );
    }

    if (this.evaluation.activeConflicts.length > 0) {
      const c = this.evaluation.activeConflicts[0];
      slot.appendChild(
        el(
          'div',
          { className: 'conflict-strip' },
          el('strong', { textContent: `LIVE CONFLICT (${c.clauseA} × ${c.clauseB}):` }),
          c.reason,
        ),
      );
    }

    if (this.blastRadius?.active) {
      const br = this.blastRadius;
      slot.appendChild(
        el(
          'div',
          { className: 'blast-strip' },
          el(
            'div',
            { styles: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
            el('strong', { styles: { color: '#7dd3fc' }, textContent: `Blast Radius (${br.focusLabel}):` }),
            el('span', { styles: { color: 'var(--text-muted)' }, textContent: 'Inputs:' }),
            ...(br.upstreamVars.length > 0
              ? br.upstreamVars.map((uv) => el('span', { className: 'pill pill-accent', textContent: uv }))
              : [el('span', { className: 'pill', textContent: 'None' })]),
            el('span', { styles: { color: 'var(--text-muted)' }, textContent: 'Impacts:' }),
            ...Array.from(br.relatedClauseRefs).map((cr) =>
              el('span', { className: 'pill pill-amber', textContent: cr }),
            ),
          ),
          el('button', {
            className: 'btn btn-ghost btn-sm',
            textContent: 'Clear (Esc)',
            onClick: () => this.clearBlastRadius(),
          }),
        ),
      );
    }
  }

  private buildSafePathCard(): HTMLElement {
    const targetInput = el('input', {
      type: 'number',
      className: 'modal-input tabular',
      id: 'goalseek-target',
      value: String(this.goalMaxExposure),
      styles: { width: '96px', padding: '4px 8px' },
      onChange: (e: Event) => {
        this.goalMaxExposure = Number((e.target as HTMLInputElement).value || 0);
      },
    });

    const findBtn = el('button', {
      className: 'btn btn-sm',
      id: 'btn-find-safe-path',
      textContent: 'Find Safe Path',
      onClick: () => {
        void this.handleGoalSeek();
      },
    });

    return el(
      'div',
      {},
      el(
        'div',
        { className: 'section-header' },
        el('span', { textContent: 'Goal-Seek Safe Path' }),
        el('span', { className: 'tabular', textContent: 'MIN L1 SOLVER' }),
      ),
      el(
        'div',
        { className: 'control-card' },
        el(
          'div',
          { styles: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' } },
          el('span', { styles: { fontSize: '11.5px', color: 'var(--text-secondary)' }, textContent: 'Max Exposure ($)' }),
          targetInput,
          findBtn,
        ),
        el('div', { id: 'goalseek-result-slot' }),
      ),
    );
  }

  private async handleGoalSeek(): Promise<void> {
    const entry = this.getCurrent();
    if (!entry) return;
    const targetEl = this.root.querySelector('#goalseek-target') as HTMLInputElement | null;
    const targetVal = targetEl ? Number(targetEl.value) : this.goalMaxExposure;
    this.goalMaxExposure = Number.isFinite(targetVal) ? targetVal : 0;

    const resp = await fetch('/api/goalseek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contractId: entry.contract.id,
        inputs: this.inputs,
        maxExposure: this.goalMaxExposure,
        jurisdiction: this.jurisdiction,
        activeRedlineIds: Array.from(this.activeRedlineIds),
      }),
    });
    this.safePathResult = (await resp.json()) as SafePathResult;
    this.renderSafePathResult();
  }

  private renderSafePathResult(): void {
    const slot = this.root.querySelector('#goalseek-result-slot');
    if (!slot) return;
    clearEl(slot);
    const sp = this.safePathResult;
    if (!sp) return;

    if (!sp.feasible) {
      slot.appendChild(
        el('div', {
          className: 'pill pill-crimson',
          styles: { borderRadius: '6px', padding: '6px 8px', display: 'block', whiteSpace: 'normal' },
          textContent: sp.message,
        }),
      );
      return;
    }

    const box = el(
      'div',
      { styles: { display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: '5px', borderTop: '1px solid var(--border)' } },
      el('div', { styles: { fontSize: '11px', color: '#6ee7b7' }, textContent: sp.message }),
      ...sp.changedVariables.map((ch) =>
        el('div', {
          className: 'tabular',
          styles: { fontSize: '10.5px', color: 'var(--text-secondary)' },
          textContent: `• ${ch.label}: ${String(ch.from)} → ${String(ch.to)}`,
        }),
      ),
    );
    if (sp.bestInputs && sp.changedVariables.length > 0) {
      box.appendChild(
        el('button', {
          className: 'btn btn-emerald btn-sm',
          id: 'btn-apply-safe-path',
          textContent: 'Apply Safe Path',
          onClick: () => {
            if (sp.bestInputs) this.applyWitnessInputs(sp.bestInputs);
          },
        }),
      );
    }
    slot.appendChild(box);
  }

  private updateTabsUI(): void {
    this.root.querySelector('#tab-doc')?.classList.toggle('active', this.rightTab === 'document');
    this.root.querySelector('#tab-ast')?.classList.toggle('active', this.rightTab === 'ast');
  }

  private renderRightFilterBar(): void {
    const bar = this.root.querySelector('#right-filter-bar');
    if (!bar) return;
    clearEl(bar);

    const chips: Array<{ id: 'all' | 'triggered' | 'conflicts'; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'triggered', label: 'Triggered' },
      { id: 'conflicts', label: 'Conflicts' },
    ];
    for (const ch of chips) {
      bar.appendChild(
        el('button', {
          className: `chip-btn ${this.rightFilter === ch.id ? 'active' : ''}`,
          textContent: ch.label,
          onClick: () => {
            this.rightFilter = ch.id;
            this.renderRightFilterBar();
            this.renderRightPane();
          },
        }),
      );
    }
  }

  private renderControlsOnly(): void {
    const entry = this.getCurrent();
    const slot = this.root.querySelector('#controls-slot');
    if (!entry || !slot) return;
    clearEl(slot);

    for (const v of entry.contract.variables) {
      const val = this.inputs[v.id] ?? v.defaultValue;
      const labelWrap = el(
        'div',
        { className: 'control-label-wrap' },
        el('label', { className: 'control-label', for: `ctrl-${v.id}`, textContent: v.label }),
        el('span', { className: 'info-badge', title: v.description, textContent: '?' }),
      );

      if (v.type === 'number') {
        const display =
          v.unit === '$' ? `$${Number(val).toLocaleString('en-US')}` : `${val}${v.unit ? ' ' + v.unit : ''}`;
        const badge = el('span', { className: 'control-val', id: `val-${v.id}`, textContent: display });
        const range = el('input', {
          type: 'range',
          id: `ctrl-${v.id}`,
          'data-var-id': v.id,
          min: v.min ?? 0,
          max: v.max ?? 100,
          step: v.step ?? 1,
          value: Number(val),
        }) as HTMLInputElement;

        range.addEventListener('input', () => {
          const num = Number(range.value);
          this.inputs[v.id] = num;
          this.activeScenarioId = null;
          badge.textContent =
            v.unit === '$' ? `$${num.toLocaleString('en-US')}` : `${num}${v.unit ? ' ' + v.unit : ''}`;
          void this.runEvaluation();
        });
        range.addEventListener('change', () => {
          this.renderQuickScenarios();
          void this.refreshVisualMath();
        });

        slot.appendChild(
          el('div', { className: 'control-row' }, el('div', { className: 'control-top' }, labelWrap, badge), range),
        );
      } else if (v.type === 'boolean') {
        const isOn = Boolean(val);
        const btn = el(
          'button',
          {
            type: 'button',
            className: `toggle-btn ${isOn ? 'on' : ''}`,
            'data-bool-id': v.id,
          },
          el('span', { textContent: isOn ? 'TRUE (Active)' : 'FALSE (Inactive)' }),
          el('span', { className: 'tabular', textContent: isOn ? 'ON' : 'OFF' }),
        );
        btn.addEventListener('click', () => {
          const next = !Boolean(this.inputs[v.id]);
          this.inputs[v.id] = next;
          this.activeScenarioId = null;
          btn.classList.toggle('on', next);
          clearEl(btn);
          btn.appendChild(el('span', { textContent: next ? 'TRUE (Active)' : 'FALSE (Inactive)' }));
          btn.appendChild(el('span', { className: 'tabular', textContent: next ? 'ON' : 'OFF' }));
          this.renderQuickScenarios();
          void this.runEvaluation();
          void this.refreshVisualMath();
        });
        slot.appendChild(
          el('div', { className: 'control-row' }, el('div', { className: 'control-top' }, labelWrap), btn),
        );
      } else {
        const selectEl = el(
          'select',
          {
            className: 'select-input',
            id: `ctrl-${v.id}`,
            'data-enum-id': v.id,
            onChange: (e: Event) => {
              this.inputs[v.id] = (e.target as HTMLSelectElement).value;
              this.activeScenarioId = null;
              this.renderQuickScenarios();
              void this.runEvaluation();
              void this.refreshVisualMath();
            },
          },
          ...(v.options ?? []).map((o) =>
            el('option', { value: o.value, selected: String(val) === o.value, textContent: o.label }),
          ),
        );
        slot.appendChild(
          el('div', { className: 'control-row' }, el('div', { className: 'control-top' }, labelWrap), selectEl),
        );
      }
    }
  }

  private renderAnomaliesOnly(): void {
    const entry = this.getCurrent();
    const slot = this.root.querySelector('#anomalies-slot');
    if (!entry || !slot) return;
    clearEl(slot);

    if (entry.analysis.anomalies.length === 0) {
      slot.appendChild(
        el('div', {
          className: 'control-card',
          styles: { color: '#6ee7b7', fontSize: '11.5px' },
          textContent: `No contradictions, deadlocks, or penalty cliffs detected across ${entry.analysis.statesChecked} verified states.`,
        }),
      );
      return;
    }

    for (const a of entry.analysis.anomalies) {
      const badgeCls =
        a.type === 'contradiction'
          ? 'pill-crimson'
          : a.type === 'predatory_trap'
            ? 'pill-amber'
            : 'pill-violet';
      slot.appendChild(
        el(
          'div',
          { className: `anomaly-card ${a.type}` },
          el(
            'div',
            { className: 'anomaly-head' },
            el('div', { className: 'anomaly-title', textContent: a.title }),
            el('span', {
              className: `pill ${badgeCls}`,
              textContent: a.type.replace('_', ' ').toUpperCase(),
            }),
          ),
          el('div', { className: 'anomaly-desc', textContent: a.explanation }),
          el(
            'div',
            { styles: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' } },
            el('span', {
              className: 'tabular',
              styles: { fontSize: '10.5px', color: 'var(--text-muted)' },
              textContent: `Witness: ${fmtMoney(a.impactAtWitness)}`,
            }),
            el('button', {
              className: 'btn btn-sm',
              textContent: 'Simulate Witness →',
              onClick: () => this.applyWitnessInputs(a.witnessInputs, a.involvedClauseRefs[0], null),
            }),
          ),
        ),
      );
    }
  }

  private updateDynamicPanels(resetGraphPositions: boolean): void {
    const entry = this.getCurrent();
    if (!entry || !this.evaluation) return;
    const ev = this.evaluation;

    // 1. Exposure KPI Card
    const exposureSlot = this.root.querySelector('#exposure-slot');
    if (exposureSlot) {
      clearEl(exposureSlot);
      const jurMeta = JURISDICTIONS.find((j) => j.id === ev.jurisdiction);
      const statuteSavings = Math.round((ev.contractualExposure - ev.enforceableExposure) * 100) / 100;
      const hasStatuteDiff = ev.enforceableExposure !== ev.contractualExposure;
      const deltaVsDefault = Math.round((ev.enforceableExposure - this.defaultBaselineExposure) * 100) / 100;

      const totalMag = Math.max(
        1,
        ev.totalPenaltiesAndFees + ev.totalForfeitures + ev.totalCreditsAndPayouts,
      );
      const penPct = (ev.totalPenaltiesAndFees / totalMag) * 100;
      const forfPct = (ev.totalForfeitures / totalMag) * 100;
      const credPct = (ev.totalCreditsAndPayouts / totalMag) * 100;

      const hasRedline = this.activeRedlineIds.size > 0 && this.baselineEvaluation;
      const redlineSavings = hasRedline
        ? Math.round((this.baselineEvaluation!.enforceableExposure - ev.enforceableExposure) * 100) / 100
        : 0;

      const card = el(
        'div',
        { className: 'exposure-card', id: 'exposure-card' },
        el(
          'div',
          { className: 'exposure-dual-row' },
          el(
            'div',
            { className: 'exposure-col' },
            el('div', { className: 'exposure-label', textContent: 'CONTRACTUAL EXPOSURE' }),
            el('div', {
              id: 'contractual-exposure-val',
              className: `exposure-value ${ev.contractualExposure > 0 ? 'negative' : 'positive'}`,
              textContent: fmtMoney(ev.contractualExposure),
            }),
          ),
          el(
            'div',
            { className: 'exposure-col' },
            el('div', { className: 'exposure-label', textContent: 'ENFORCEABLE EXPOSURE' }),
            el('div', {
              id: 'enforceable-exposure-val',
              className: `exposure-value ${ev.enforceableExposure > 0 ? 'negative' : 'positive'}`,
              textContent: fmtMoney(ev.enforceableExposure),
            }),
          ),
        ),
        el(
          'div',
          { className: 'exposure-meta-row' },
          el('span', {
            className: 'pill',
            textContent: jurMeta?.shortLabel ?? 'Contract Only',
          }),
          hasStatuteDiff
            ? el('span', {
                className: 'pill pill-emerald',
                textContent:
                  statuteSavings > 0
                    ? `Statute saves $${statuteSavings.toLocaleString('en-US')}`
                    : `Statute delta: ${fmtMoney(statuteSavings)}`,
              })
            : null,
          deltaVsDefault !== 0
            ? el('span', {
                className: `pill ${deltaVsDefault < 0 ? 'pill-emerald' : 'pill-crimson'}`,
                textContent: `Δ ${deltaVsDefault > 0 ? '+' : '-'}$${Math.abs(deltaVsDefault).toLocaleString('en-US')}`,
              })
            : null,
          hasRedline && redlineSavings > 0
            ? el('span', {
                className: 'pill pill-accent',
                textContent: `Redline saves $${redlineSavings.toLocaleString('en-US')}`,
              })
            : null,
        ),
        el(
          'div',
          { className: 'ratio-bar', title: 'Proportional breakdown: Penalties (red), Forfeitures (amber), Credits (emerald)' },
          el('div', { className: 'ratio-seg-penalty', styles: { width: `${penPct}%` } }),
          el('div', { className: 'ratio-seg-forfeit', styles: { width: `${forfPct}%` } }),
          el('div', { className: 'ratio-seg-credit', styles: { width: `${credPct}%` } }),
        ),
        el(
          'div',
          { className: 'exposure-subgrid' },
          el(
            'div',
            {},
            el('div', { className: 'substat-label', textContent: 'Penalties' }),
            el('div', {
              className: 'substat-val',
              styles: { color: '#fca5a5' },
              textContent: `$${ev.totalPenaltiesAndFees.toLocaleString('en-US')}`,
            }),
          ),
          el(
            'div',
            {},
            el('div', { className: 'substat-label', textContent: 'Forfeitures' }),
            el('div', {
              className: 'substat-val',
              styles: { color: '#fcd34d' },
              textContent: `$${ev.totalForfeitures.toLocaleString('en-US')}`,
            }),
          ),
          el(
            'div',
            {},
            el('div', { className: 'substat-label', textContent: 'Credits' }),
            el('div', {
              className: 'substat-val',
              styles: { color: '#6ee7b7' },
              textContent: `$${ev.totalCreditsAndPayouts.toLocaleString('en-US')}`,
            }),
          ),
        ),
      );
      exposureSlot.appendChild(card);
    }

    // 2. Itemized Financial Ledger
    const ledgerSlot = this.root.querySelector('#ledger-slot');
    if (ledgerSlot) {
      clearEl(ledgerSlot);
      if (ev.ledger.length === 0) {
        ledgerSlot.appendChild(
          el('div', {
            className: 'ledger-item',
            styles: { color: 'var(--text-muted)' },
            textContent: 'No monetary clauses triggered under current inputs.',
          }),
        );
      } else {
        for (const item of ev.ledger) {
          const isCredit = item.direction === 'credit' || item.direction === 'payout';
          const ov = item.statutoryOverride;
          ledgerSlot.appendChild(
            el(
              'div',
              { className: 'ledger-item' },
              el(
                'div',
                { className: 'ledger-top' },
                el(
                  'span',
                  { className: 'ledger-title' },
                  el('span', { className: 'tabular', styles: { color: 'var(--accent)' }, textContent: item.clauseRef }),
                  ` · ${item.label}`,
                ),
                el('span', {
                  className: 'ledger-amt',
                  styles: { color: isCredit ? '#34d399' : '#f87171' },
                  textContent: `${isCredit ? '-' : '+'}$${item.amount.toLocaleString('en-US')}`,
                }),
              ),
              el('div', {
                className: 'ledger-math',
                textContent: `${item.formulaDisplay} → ${item.resolvedEquation}`,
              }),
              ov
                ? el(
                    'div',
                    { styles: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginTop: '2px' } },
                    el('span', {
                      className: 'pill pill-emerald',
                      textContent: `OVERRIDDEN (${ov.citation})`,
                    }),
                    el('span', {
                      className: 'tabular',
                      styles: { fontSize: '10.5px', color: '#6ee7b7' },
                      textContent: `Enforceable: $${ov.enforceableAmount.toLocaleString('en-US')}`,
                    }),
                  )
                : null,
            ),
          );
        }
      }
    }

    // 3. Docked Conflict / Blast Alerts (outside graph canvas)
    this.renderCenterDockedAlerts();

    // 4. State Graph
    this.graph?.setData(entry.contract, ev, resetGraphPositions, this.blastRadius);

    // 5. Analytics Dock & Right Pane
    this.renderAnalyticsDockShell();
    this.renderRightPane();
  }

  private renderAnalyticsDockShell(): void {
    const slot = this.root.querySelector('#analytics-dock-slot');
    const ev = this.evaluation;
    if (!slot || !ev) return;
    clearEl(slot);

    const oblCount = ev.activeObligations.length + ev.activeRights.length;
    const tabs: Array<{ id: 'cliff' | 'timeline' | 'obligations'; label: string }> = [
      { id: 'cliff', label: 'Penalty Cliff (1D / 2D)' },
      { id: 'timeline', label: 'Timeline & Cure Window' },
      { id: 'obligations', label: `Obligations & Rights (${oblCount})` },
    ];

    const tabBar = el(
      'div',
      { className: 'dock-tabs' },
      el(
        'div',
        { className: 'dock-tab-list' },
        ...tabs.map((t) =>
          el('button', {
            className: `tab-btn ${this.dockTab === t.id ? 'active' : ''}`,
            id: `dock-tab-${t.id}`,
            textContent: t.label,
            onClick: () => {
              this.dockTab = t.id;
              this.renderAnalyticsDockShell();
            },
          }),
        ),
      ),
      el('div', { id: 'dock-meta-right', className: 'tabular', styles: { fontSize: '10.5px', color: 'var(--text-muted)' } }),
    );

    const body = el('div', { className: 'dock-body', id: 'dock-body' });
    slot.appendChild(tabBar);
    slot.appendChild(body);
    this.renderDockBody();
  }

  private renderDockBody(): void {
    const entry = this.getCurrent();
    const body = this.root.querySelector('#dock-body');
    const metaRight = this.root.querySelector('#dock-meta-right');
    if (!entry || !body || !this.evaluation) return;
    clearEl(body);
    if (metaRight) metaRight.textContent = '';

    if (this.dockTab === 'cliff') {
      const numVars = entry.contract.variables.filter((v) => v.type === 'number');
      if (numVars.length === 0) {
        body.appendChild(el('div', { styles: { color: 'var(--text-muted)' }, textContent: 'No numeric variables available.' }));
        return;
      }

      const btn1d = el('button', {
        id: 'btn-math-1d',
        className: this.mathMode === '1d' ? 'active' : '',
        textContent: '1D Curve',
        onClick: () => {
          this.mathMode = '1d';
          void this.refreshVisualMath();
        },
      });
      const btn2d = el('button', {
        id: 'btn-math-2d',
        className: this.mathMode === '2d' ? 'active' : '',
        textContent: '2D Heatmap',
        onClick: () => {
          this.mathMode = '2d';
          void this.refreshVisualMath();
        },
      });

      const xSelect = el(
        'select',
        {
          className: 'select-input',
          id: 'math-var-x',
          onChange: (e: Event) => {
            this.mathVarX = (e.target as HTMLSelectElement).value;
            void this.refreshVisualMath();
          },
        },
        ...numVars.map((v) =>
          el('option', { value: v.id, selected: v.id === this.mathVarX, textContent: `X: ${v.label}` }),
        ),
      );
      const ySelect = el(
        'select',
        {
          className: 'select-input',
          id: 'math-var-y',
          onChange: (e: Event) => {
            this.mathVarY = (e.target as HTMLSelectElement).value;
            void this.refreshVisualMath();
          },
        },
        ...numVars.map((v) =>
          el('option', { value: v.id, selected: v.id === this.mathVarY, textContent: `Y: ${v.label}` }),
        ),
      );

      const tooltipEl = el('div', { className: 'heatmap-tooltip', id: 'heatmap-tooltip', textContent: this.heatmapHoverText });

      body.appendChild(
        el(
          'div',
          { className: 'visual-math-head' },
          el('div', { styles: { display: 'flex', alignItems: 'center', gap: '6px' } }, el('div', { className: 'seg-toggle' }, btn1d, btn2d), xSelect, this.mathMode === '2d' ? ySelect : null),
          tooltipEl,
        ),
      );

      const chartSlot = el('div', { id: 'visual-math-chart' });
      body.appendChild(chartSlot);
      this.renderVisualMathChartInto(chartSlot, tooltipEl);
      return;
    }

    if (this.dockTab === 'timeline') {
      const tl = this.evaluation.timeline;
      if (!tl || tl.events.length === 0) {
        body.appendChild(
          el('div', {
            styles: { color: 'var(--text-muted)', paddingTop: '12px' },
            textContent: 'This agreement has no multi-step temporal or cure-window events defined.',
          }),
        );
        return;
      }

      if (metaRight) {
        metaRight.textContent = `Span: 0–${tl.totalSpanDays}d${tl.compoundingPenalty > 0 ? ` · Compounding: $${tl.compoundingPenalty.toLocaleString('en-US')}` : ''}`;
      }

      const headerBadges = el(
        'div',
        { styles: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        tl.compoundingPenalty > 0
          ? el('span', {
              className: 'pill pill-amber',
              textContent: `Daily Compounding: $${tl.compoundingPenalty.toLocaleString('en-US')}`,
            })
          : null,
        ...tl.temporalDeadlocks.map((td) =>
          el('span', {
            className: 'pill pill-violet',
            title: td.detail,
            textContent: `Deadlock: ${td.title}`,
          }),
        ),
      );
      if (headerBadges.childNodes.length > 0) body.appendChild(headerBadges);

      // Generous 60px horizontal viewBox padding + alternating top/bottom staggered labels
      const width = 760;
      const height = 84;
      const padX = 60;
      const axisY = 42;
      const span = Math.max(1, tl.totalSpanDays);

      const svg = svgEl('svg', {
        viewBox: `0 0 ${width} ${height}`,
        width: '100%',
        class: 'timeline-svg',
      });

      svg.appendChild(
        svgEl('line', {
          x1: padX,
          y1: axisY,
          x2: width - padX,
          y2: axisY,
          stroke: '#334155',
          'stroke-width': 2,
        }),
      );

      tl.events.forEach((ev, idx) => {
        const ratio = Math.min(1, Math.max(0, ev.day / span));
        const cx = padX + ratio * (width - padX * 2);
        const fill = ev.status === 'deadlock' ? '#a855f7' : ev.status === 'warning' ? '#f59e0b' : '#10b981';
        const isTop = idx % 2 === 0;
        const labelY = isTop ? 14 : 74;
        const stemEnd = isTop ? 20 : 62;

        svg.appendChild(
          svgEl('line', { x1: cx, y1: axisY, x2: cx, y2: stemEnd, stroke: fill, 'stroke-width': 1, 'stroke-opacity': 0.55 }),
        );

        const dot = svgEl('circle', { cx, cy: axisY, r: 5.5, fill, stroke: '#0f1623', 'stroke-width': 2 });
        dot.appendChild(svgEl('title', {}, `Day ${ev.day} — ${ev.label}: ${ev.detail}`));
        svg.appendChild(dot);

        const shortLabel = ev.label.length > 16 ? `${ev.label.slice(0, 15)}…` : ev.label;
        const txt = svgEl(
          'text',
          {
            x: cx,
            y: labelY,
            'text-anchor': 'middle',
            fill: '#cbd5e1',
            'font-size': 10,
            'font-family': 'monospace',
          },
          `D${ev.day} ${shortLabel}`,
        );
        txt.appendChild(svgEl('title', {}, `Day ${ev.day} — ${ev.label}: ${ev.detail}`));
        svg.appendChild(txt);
      });

      body.appendChild(svg);
      return;
    }

    // (c) Obligations & Rights tab
    const obls = this.evaluation.activeObligations;
    const rights = this.evaluation.activeRights;
    body.appendChild(
      el(
        'div',
        { className: 'obligations-grid' },
        el(
          'div',
          { className: 'obl-col' },
          el('div', { className: 'section-header', textContent: `Active Obligations (${obls.length})` }),
          ...(obls.length > 0
            ? obls.map((o) => el('div', { styles: { fontSize: '11.5px', color: '#fca5a5' }, textContent: `• ${o}` }))
            : [el('div', { styles: { fontSize: '11.5px', color: 'var(--text-muted)' }, textContent: 'No obligations triggered.' })]),
        ),
        el(
          'div',
          { className: 'obl-col' },
          el('div', { className: 'section-header', textContent: `Unlocked Rights (${rights.length})` }),
          ...(rights.length > 0
            ? rights.map((r) => el('div', { styles: { fontSize: '11.5px', color: '#6ee7b7' }, textContent: `• ${r}` }))
            : [el('div', { styles: { fontSize: '11.5px', color: 'var(--text-muted)' }, textContent: 'No special rights unlocked.' })]),
        ),
      ),
    );
  }

  private renderVisualMathChartInto(chartSlot: HTMLElement, tooltipEl: HTMLElement): void {
    clearEl(chartSlot);

    if (this.mathMode === '1d') {
      const pts = this.sweep1dPoints;
      if (pts.length === 0) return;
      const w = 720;
      const h = 114;
      const padL = 56;
      const padR = 20;
      const padT = 12;
      const padB = 22;
      const allVals = pts.flatMap((p) => [p.exposure, p.enforceable]);
      const minV = Math.min(...allVals, 0);
      const maxV = Math.max(...allVals, 100);
      const spanV = Math.max(1, maxV - minV);

      const toX = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * (w - padL - padR);
      const toY = (val: number) => padT + (1 - (val - minV) / spanV) * (h - padT - padB);

      const svg = svgEl('svg', { viewBox: `0 0 ${w} ${h}`, width: '100%', class: 'math-svg-1d' });
      const dContract = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i)} ${toY(p.exposure)}`).join(' ');
      const dEnforce = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i)} ${toY(p.enforceable)}`).join(' ');

      svg.appendChild(svgEl('path', { d: dContract, fill: 'none', stroke: '#ef4444', 'stroke-width': 2 }));
      svg.appendChild(svgEl('path', { d: dEnforce, fill: 'none', stroke: '#38bdf8', 'stroke-width': 2, 'stroke-dasharray': '4 3' }));

      pts.forEach((p, i) => {
        const dot = svgEl('circle', {
          cx: toX(i),
          cy: toY(p.enforceable),
          r: 4,
          fill: '#38bdf8',
          class: 'svg-clickable',
        });
        dot.addEventListener('mouseenter', () => {
          tooltipEl.textContent = `X=${p.x} | Contractual: ${fmtMoney(p.exposure)} | Enforceable: ${fmtMoney(p.enforceable)}`;
        });
        dot.addEventListener('click', () => {
          this.inputs[this.mathVarX] = p.x;
          this.renderControlsOnly();
          void this.runEvaluation();
        });
        svg.appendChild(dot);
      });

      svg.appendChild(svgEl('text', { x: 4, y: padT + 8, fill: '#94a3b8', 'font-size': 9, 'font-family': 'monospace' }, fmtMoney(maxV)));
      svg.appendChild(svgEl('text', { x: 4, y: h - padB, fill: '#94a3b8', 'font-size': 9, 'font-family': 'monospace' }, fmtMoney(minV)));
      chartSlot.appendChild(svg);
      return;
    }

    const data = this.sweep2dResult;
    if (!data || data.grid.length === 0) return;

    const cols = data.xValues.length;
    const rows = data.yValues.length;
    const cellW = 46;
    const cellH = 10;
    const padL = 62;
    const padT = 6;
    const svgW = padL + cols * cellW + 18;
    const svgH = padT + rows * cellH + 20;

    const minExp = data.minExposure;
    const maxExp = Math.max(data.maxExposure, minExp + 1);

    const svg = svgEl('svg', {
      viewBox: `0 0 ${svgW} ${svgH}`,
      width: '100%',
      class: 'math-svg-2d',
    });

    for (let yi = 0; yi < rows; yi++) {
      const rowIdx = rows - 1 - yi;
      if (yi % 3 === 0 || yi === rows - 1) {
        svg.appendChild(
          svgEl(
            'text',
            {
              x: padL - 6,
              y: padT + yi * cellH + cellH * 0.8,
              'text-anchor': 'end',
              fill: '#94a3b8',
              'font-size': 9,
              'font-family': 'monospace',
            },
            String(data.yValues[rowIdx]),
          ),
        );
      }

      for (let xi = 0; xi < cols; xi++) {
        const cell = data.grid[rowIdx * cols + xi];
        const t = (cell.enforceableExposure - minExp) / (maxExp - minExp);
        const color =
          cell.enforceableExposure <= 0
            ? '#10b981'
            : t < 0.45
              ? '#0ea5e9'
              : t < 0.75
                ? '#f59e0b'
                : '#ef4444';

        const rect = svgEl('rect', {
          x: padL + xi * cellW,
          y: padT + yi * cellH,
          width: cellW - 1.5,
          height: cellH - 1.5,
          rx: 2,
          fill: color,
          'fill-opacity': 0.35 + 0.65 * Math.max(0.2, t),
          stroke: cell.isCliff ? '#ffffff' : 'transparent',
          'stroke-width': cell.isCliff ? 1 : 0,
          class: 'svg-clickable',
        });

        rect.addEventListener('mouseenter', () => {
          tooltipEl.textContent = `${data.varX.id}=${cell.x}, ${data.varY.id}=${cell.y} → Enforceable: ${fmtMoney(cell.enforceableExposure)}${cell.isCliff ? ' [CLIFF]' : ''}`;
        });
        rect.addEventListener('click', () => {
          this.inputs[data.varX.id] = cell.x;
          this.inputs[data.varY.id] = cell.y;
          this.activeScenarioId = null;
          this.renderQuickScenarios();
          this.renderControlsOnly();
          void this.runEvaluation();
        });
        svg.appendChild(rect);
      }
    }

    for (let xi = 0; xi < cols; xi += 3) {
      svg.appendChild(
        svgEl(
          'text',
          {
            x: padL + xi * cellW + cellW / 2,
            y: padT + rows * cellH + 13,
            'text-anchor': 'middle',
            fill: '#94a3b8',
            'font-size': 9,
            'font-family': 'monospace',
          },
          String(data.xValues[xi]),
        ),
      );
    }

    chartSlot.appendChild(svg);
  }

  private renderRightPane(): void {
    const entry = this.getCurrent();
    const slot = this.root.querySelector('#right-pane-slot');
    if (!entry || !this.evaluation || !slot) return;
    clearEl(slot);

    const ev = this.evaluation;
    const activeSet = new Set(ev.activeClauseRefs);
    const conflictRefs = new Set<string>();
    for (const ac of ev.activeConflicts) {
      conflictRefs.add(ac.clauseA);
      conflictRefs.add(ac.clauseB);
    }
    const blast = this.blastRadius?.active ? this.blastRadius : null;

    if (this.rightTab === 'document') {
      const filteredClauses = entry.contract.clauses.filter((c) => {
        if (this.rightFilter === 'triggered') return activeSet.has(c.ref);
        if (this.rightFilter === 'conflicts') {
          return conflictRefs.has(c.ref) || (c.conflictsWithRefs?.length ?? 0) > 0 || (c.overriddenByRefs?.length ?? 0) > 0;
        }
        return true;
      });

      if (filteredClauses.length === 0) {
        slot.appendChild(
          el('div', { styles: { color: 'var(--text-muted)', fontSize: '12px' }, textContent: 'No clauses match the selected filter.' }),
        );
        return;
      }

      for (const c of filteredClauses) {
        const isTriggered = activeSet.has(c.ref);
        const isSelected = this.selectedClauseRef === c.ref;
        const inBlast = blast ? blast.relatedClauseRefs.has(c.ref) : true;
        const trace = ev.evalTrace.find((t) => t.clauseId === c.id);
        const isRedlined = Boolean(c.redline && this.activeRedlineIds.has(c.redline.id));
        const statuteOv = ev.statutoryOverrides.find((o) => o.clauseRef === c.ref);

        const cls = [
          'clause-card',
          isTriggered ? 'triggered' : '',
          `sev-${c.severity}`,
          isSelected ? 'selected' : '',
          blast && !inBlast ? 'dimmed' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const spanText = c.sourceSpan ? `[${c.sourceSpan[0]}..${c.sourceSpan[1]}]` : '';
        const citationBadge = c.citationGrounded
          ? el('span', { className: 'pill pill-emerald', textContent: `Grounded ${spanText}` })
          : el('span', {
              className: 'pill pill-amber',
              title: c.citationWarning ?? 'Unverified citation',
              textContent: 'Ungrounded Citation',
            });

        const card = el(
          'div',
          {
            className: cls,
            role: 'button',
            tabindex: '0',
            'aria-label': `${c.ref}: ${c.title}`,
            'data-clause-card': c.ref,
          },
          el(
            'div',
            { className: 'clause-head' },
            el('span', { className: 'clause-ref', textContent: `${c.ref} · ${c.category.toUpperCase()}` }),
            el(
              'div',
              { styles: { display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' } },
              citationBadge,
              statuteOv ? el('span', { className: 'pill pill-emerald', textContent: 'STATUTE OVERRIDE' }) : null,
              el('span', {
                className: `pill ${
                  isTriggered
                    ? c.severity === 'critical'
                      ? 'pill-crimson'
                      : c.severity === 'caution'
                        ? 'pill-amber'
                        : 'pill-emerald'
                    : ''
                }`,
                textContent: isTriggered ? 'ACTIVE' : 'INACTIVE',
              }),
            ),
          ),
          el('div', { className: 'clause-title', textContent: c.title }),
          el('div', { className: 'clause-text', textContent: isRedlined && c.redline ? c.redline.proposedText : c.rawText }),
          c.citationGrounded === false && c.citationWarning
            ? el('div', { styles: { fontSize: '10.5px', color: '#fcd34d' }, textContent: `⚠ ${c.citationWarning}` })
            : null,
          el(
            'div',
            { className: 'clause-cond' },
            `Guard: ${isRedlined && c.redline ? c.redline.proposedConditionDisplay : c.conditionDisplay}`,
            trace && trace.impact !== 0
              ? el('strong', {
                  styles: { color: trace.impact > 0 ? '#fca5a5' : '#6ee7b7' },
                  textContent: ` (${trace.impact > 0 ? '+' : '-'}$${Math.abs(trace.impact).toLocaleString('en-US')})`,
                })
              : null,
          ),
          trace && isTriggered
            ? el('div', { styles: { fontSize: '11px', color: 'var(--text-secondary)' }, textContent: `↳ ${trace.notes}` })
            : null,
        );

        if (c.redline) {
          const rl = c.redline;
          const redlineBox = el(
            'div',
            { className: 'redline-box' },
            el('div', { styles: { fontSize: '11px', fontWeight: '600', color: '#6ee7b7' }, textContent: rl.label }),
            el('div', { styles: { fontSize: '11px', color: 'var(--text-secondary)' }, textContent: rl.summary }),
            el('button', {
              className: `btn btn-sm ${isRedlined ? 'btn-amber' : 'btn-emerald'}`,
              textContent: isRedlined ? 'Revert Redline' : 'Apply Fair Counter-Proposal',
              onClick: (e: Event) => {
                e.stopPropagation();
                if (this.activeRedlineIds.has(rl.id)) this.activeRedlineIds.delete(rl.id);
                else this.activeRedlineIds.add(rl.id);
                void this.refreshAnalysisAndEval();
                void this.refreshVisualMath();
              },
            }),
          );
          card.appendChild(redlineBox);
        }

        card.addEventListener('click', () => {
          this.selectedClauseRef = c.ref;
          this.updateBlastRadiusForRef(c.ref);
        });
        card.addEventListener('keydown', (e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.selectedClauseRef = c.ref;
            this.updateBlastRadiusForRef(c.ref);
          }
        });

        slot.appendChild(card);
      }
      return;
    }

    // Typed AST & Trace Tab
    const filteredTrace = ev.evalTrace.filter((t) => {
      if (this.rightFilter === 'triggered') return t.evaluated;
      if (this.rightFilter === 'conflicts') {
        const cl = entry.contract.clauses.find((c) => c.id === t.clauseId);
        return (
          conflictRefs.has(t.clauseRef) ||
          (cl?.conflictsWithRefs?.length ?? 0) > 0 ||
          (cl?.overriddenByRefs?.length ?? 0) > 0
        );
      }
      return true;
    });

    slot.appendChild(
      el(
        'div',
        { className: 'section-header' },
        el('span', { textContent: 'Deterministic Evaluation Trace' }),
        el('span', { className: 'pill pill-emerald', textContent: `STATE: ${ev.activeStateId}` }),
      ),
    );

    for (const t of filteredTrace) {
      const bindingEntries = Object.entries(t.bindings);
      slot.appendChild(
        el(
          'div',
          {
            className: 'ledger-item',
            styles: { borderLeft: `3px solid ${t.evaluated ? '#38bdf8' : '#334155'}` },
          },
          el(
            'div',
            { className: 'ledger-top' },
            el('span', { className: 'ledger-title', textContent: `${t.clauseRef} — ${t.title}` }),
            el('span', {
              className: `pill ${t.evaluated ? 'pill-accent' : ''}`,
              textContent: t.evaluated ? 'TRUE' : 'FALSE',
            }),
          ),
          el('div', { className: 'ledger-math', textContent: `Expr: ${t.conditionDisplay}` }),
          bindingEntries.length > 0
            ? el(
                'div',
                { className: 'bindings-wrap' },
                ...bindingEntries.map(([k, v]) =>
                  el('span', { className: 'binding-chip', textContent: `${k}=${String(v)}` }),
                ),
              )
            : null,
          el('div', { styles: { fontSize: '11px', color: 'var(--text-secondary)' }, textContent: t.notes }),
        ),
      );
    }

    const astJsonText = JSON.stringify(entry.contract, null, 2);
    const copyJsonBtn = el('button', {
      className: 'btn btn-sm',
      id: 'btn-copy-ast-json',
      textContent: this.astJsonCopied ? 'Copied!' : 'Copy JSON',
      onClick: () => {
        void navigator.clipboard?.writeText(astJsonText);
        this.astJsonCopied = true;
        copyJsonBtn.textContent = 'Copied!';
        setTimeout(() => {
          this.astJsonCopied = false;
          copyJsonBtn.textContent = 'Copy JSON';
        }, 1600);
      },
    });

    slot.appendChild(
      el(
        'div',
        { className: 'section-header', styles: { marginTop: '6px' } },
        el('span', { textContent: 'Compiled Contract AST (JSON Schema)' }),
        copyJsonBtn,
      ),
    );
    slot.appendChild(el('pre', { className: 'json-box', textContent: astJsonText }));
  }

  private async openRedlineEmailModal(): Promise<void> {
    const entry = this.getCurrent();
    if (!entry) return;
    const redlineClauses = entry.contract.clauses.filter((c) => Boolean(c.redline));
    const targetIds =
      this.activeRedlineIds.size > 0
        ? Array.from(this.activeRedlineIds)
        : redlineClauses.map((c) => c.redline!.id);

    const [baseResp, proposedResp, proposedAnalyzeResp] = await Promise.all([
      fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: entry.contract.id,
          inputs: this.inputs,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: [],
        }),
      }),
      fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: entry.contract.id,
          inputs: this.inputs,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: targetIds,
        }),
      }),
      fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: entry.contract.id,
          jurisdiction: this.jurisdiction,
          activeRedlineIds: targetIds,
        }),
      }),
    ]);

    const baseEv = (await baseResp.json()) as EvaluationResult;
    const propEv = (await proposedResp.json()) as EvaluationResult;
    const propAnalysis = (await proposedAnalyzeResp.json()) as AnalyzeResponse;
    const savings = Math.round((baseEv.enforceableExposure - propEv.enforceableExposure) * 100) / 100;
    const baseAnomalies = this.baselineAnalysis?.anomalies ?? entry.analysis.anomalies;
    const resolvedCount = Math.max(0, baseAnomalies.length - propAnalysis.anomalies.length);

    const selectedClauses = redlineClauses.filter((c) => targetIds.includes(c.redline!.id));
    const lines: string[] = [
      `Subject: Requested Redlines — ${entry.contract.title}`,
      '',
      `Hello,`,
      '',
      `Following a deterministic risk review of "${entry.contract.title}", we identified ${baseAnomalies.length} structural anomalies (contradictions, deadlocks, or penalty cliffs) under standard operational scenarios.`,
      '',
      `Before signing, we propose the following targeted redlines:`,
      '',
    ];

    for (const c of selectedClauses) {
      const rl = c.redline!;
      lines.push(`• ${c.ref} (${c.title}):`);
      lines.push(`  - Current Baseline: "${c.rawText}"`);
      lines.push(`  - Proposed Redline: "${rl.proposedText}"`);
      lines.push(`  - Rationale: ${rl.summary}`);
      lines.push('');
    }

    lines.push(
      `Quantified Impact Under Simulated Scenario:`,
      `- Baseline Net Exposure: ${fmtMoney(baseEv.enforceableExposure)}`,
      `- Exposure After Counter-Proposals: ${fmtMoney(propEv.enforceableExposure)}`,
      `- Net Risk Reduction: $${Math.max(0, savings).toLocaleString('en-US')}`,
      `- Structural Anomalies Resolved: ${resolvedCount} (from ${baseAnomalies.length} to ${propAnalysis.anomalies.length})`,
      '',
      `Please let us know if these revisions are acceptable so we can proceed to execution.`,
      '',
      `Best regards,`,
    );

    this.emailText = lines.join('\n');
    this.emailCopied = false;
    this.modalKind = 'email';
    this.renderModal();
  }

  private async runComparison(): Promise<void> {
    const leftC = this.contracts.find((c) => c.contract.id === this.compareLeftId);
    const rightC = this.contracts.find((c) => c.contract.id === this.compareRightId);
    if (!leftC || !rightC) return;

    const mapInputs = (ast: ContractAST): InputValues => {
      const out: InputValues = {};
      for (const v of ast.variables) {
        if (/rent|amount|value|claim/i.test(v.id)) out[v.id] = this.compareSharedInputs.baseAmount;
        else if (/notice/i.test(v.id)) out[v.id] = this.compareSharedInputs.noticeDays;
        else if (/early/i.test(v.id)) out[v.id] = this.compareSharedInputs.daysEarly;
        else if (/late|pastdue|report/i.test(v.id)) out[v.id] = this.compareSharedInputs.daysLate;
        else if (/moved/i.test(v.id)) out[v.id] = this.compareSharedInputs.movedStates;
        else out[v.id] = v.defaultValue;
      }
      return out;
    };

    const [lEv, rEv, lAn, rAn] = await Promise.all([
      fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: leftC.contract.id,
          inputs: mapInputs(leftC.contract),
          jurisdiction: this.jurisdiction,
        }),
      }),
      fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: rightC.contract.id,
          inputs: mapInputs(rightC.contract),
          jurisdiction: this.jurisdiction,
        }),
      }),
      fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId: leftC.contract.id, jurisdiction: this.jurisdiction }),
      }),
      fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId: rightC.contract.id, jurisdiction: this.jurisdiction }),
      }),
    ]);

    this.compareResults = {
      leftEval: (await lEv.json()) as EvaluationResult,
      rightEval: (await rEv.json()) as EvaluationResult,
      leftAnalysis: (await lAn.json()) as AnalyzeResponse,
      rightAnalysis: (await rAn.json()) as AnalyzeResponse,
    };
    this.renderModal();
  }

  private renderModal(): void {
    const slot = this.root.querySelector('#modal-slot');
    if (!slot) return;
    clearEl(slot);
    if (this.modalKind === 'none') return;

    const closeBtn = el('button', {
      className: 'btn btn-sm',
      textContent: 'Close (Esc)',
      onClick: () => {
        this.modalKind = 'none';
        this.renderModal();
      },
    });

    if (this.modalKind === 'email') {
      const ta = el('textarea', {
        className: 'modal-textarea',
        styles: { minHeight: '300px' },
        textContent: this.emailText,
      }) as HTMLTextAreaElement;
      const copyBtn = el('button', {
        className: 'btn btn-primary',
        textContent: this.emailCopied ? 'Copied to Clipboard!' : 'Copy Email to Clipboard',
        onClick: () => {
          void navigator.clipboard?.writeText(ta.value);
          this.emailCopied = true;
          copyBtn.textContent = 'Copied to Clipboard!';
        },
      });
      slot.appendChild(
        el(
          'div',
          { className: 'modal-backdrop' },
          el(
            'div',
            { className: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Generated Counter-Proposal Redline Email' },
            el(
              'div',
              { styles: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
              el('div', { styles: { fontSize: '15px', fontWeight: '700' }, textContent: 'Generated Counter-Proposal Redline Email' }),
              closeBtn,
            ),
            ta,
            el('div', { styles: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } }, copyBtn),
          ),
        ),
      );
      return;
    }

    if (this.modalKind === 'compare') {
      const selLeft = el(
        'select',
        {
          className: 'modal-input',
          onChange: (e: Event) => {
            this.compareLeftId = (e.target as HTMLSelectElement).value;
            void this.runComparison();
          },
        },
        ...this.contracts.map((c) =>
          el('option', { value: c.contract.id, selected: c.contract.id === this.compareLeftId, textContent: c.contract.title }),
        ),
      );
      const selRight = el(
        'select',
        {
          className: 'modal-input',
          onChange: (e: Event) => {
            this.compareRightId = (e.target as HTMLSelectElement).value;
            void this.runComparison();
          },
        },
        ...this.contracts.map((c) =>
          el('option', { value: c.contract.id, selected: c.contract.id === this.compareRightId, textContent: c.contract.title }),
        ),
      );

      const mkSlider = (lbl: string, min: number, max: number, step: number, val: number, onCh: (n: number) => void) => {
        const vLbl = el('span', { className: 'control-val', textContent: String(val) });
        const rng = el('input', { type: 'range', min, max, step, value: val }) as HTMLInputElement;
        rng.addEventListener('input', () => {
          vLbl.textContent = rng.value;
          onCh(Number(rng.value));
        });
        rng.addEventListener('change', () => {
          void this.runComparison();
        });
        return el('div', {}, el('div', { className: 'control-top' }, el('span', { textContent: lbl }), vLbl), rng);
      };

      const renderCol = (ev: EvaluationResult | null, an: AnalyzeResponse | null, title: string) =>
        el(
          'div',
          { className: 'control-card' },
          el('div', { styles: { fontWeight: '700', fontSize: '13px' }, textContent: title }),
          el('div', { className: 'tabular', textContent: `Contractual Exposure: ${ev ? fmtMoney(ev.contractualExposure) : '...'}` }),
          el('div', {
            className: 'tabular',
            styles: { fontWeight: '700', color: 'var(--accent)' },
            textContent: `Enforceable Exposure: ${ev ? fmtMoney(ev.enforceableExposure) : '...'}`,
          }),
          el('div', {
            className: 'tabular',
            textContent: `Active Traps / Anomalies: ${an ? an.anomalies.length : '...'} | Worst-Case: ${an ? fmtMoney(an.maxExposureFound) : '...'}`,
          }),
          el('div', {
            className: 'tabular',
            styles: { fontSize: '11px', color: 'var(--text-secondary)' },
            textContent: `State: ${ev?.activeStateId ?? '...'} | Clauses: ${ev?.activeClauseRefs.join(', ') || 'None'}`,
          }),
        );

      const lAn = this.compareResults.leftAnalysis;
      const rAn = this.compareResults.rightAnalysis;
      const worstDelta =
        lAn && rAn ? Math.round((lAn.maxExposureFound - rAn.maxExposureFound) * 100) / 100 : 0;

      slot.appendChild(
        el(
          'div',
          { className: 'modal-backdrop' },
          el(
            'div',
            { className: 'modal modal-wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Side-by-Side Contract Comparison' },
            el(
              'div',
              { styles: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
              el('div', { styles: { fontSize: '15px', fontWeight: '700' }, textContent: 'Side-by-Side Contract Comparison' }),
              closeBtn,
            ),
            el('div', { className: 'compare-grid' }, selLeft, selRight),
            el(
              'div',
              { className: 'control-card' },
              el('div', { className: 'section-header', textContent: 'Shared What-If Scenario Controls' }),
              el(
                'div',
                { className: 'compare-grid' },
                mkSlider('Base Value / Rent ($)', 1000, 30000, 500, this.compareSharedInputs.baseAmount, (n) => {
                  this.compareSharedInputs.baseAmount = n;
                }),
                mkSlider('Written Notice Given (days)', 0, 120, 5, this.compareSharedInputs.noticeDays, (n) => {
                  this.compareSharedInputs.noticeDays = n;
                }),
                mkSlider('Days Early Exit (days)', 0, 90, 1, this.compareSharedInputs.daysEarly, (n) => {
                  this.compareSharedInputs.daysEarly = n;
                }),
                mkSlider('Days Payment Late (days)', 0, 90, 5, this.compareSharedInputs.daysLate, (n) => {
                  this.compareSharedInputs.daysLate = n;
                }),
              ),
            ),
            el(
              'div',
              { className: 'compare-grid' },
              renderCol(this.compareResults.leftEval, lAn, 'Contract A'),
              renderCol(this.compareResults.rightEval, rAn, 'Contract B'),
            ),
            el('div', {
              className: 'pill pill-amber',
              textContent: `Worst-Case Exposure Delta (A - B): ${worstDelta >= 0 ? `+$${worstDelta.toLocaleString('en-US')}` : `-$${Math.abs(worstDelta).toLocaleString('en-US')}`}`,
            }),
          ),
        ),
      );
      return;
    }

    // Compile Modal
    const titleInput = el('input', {
      className: 'modal-input',
      id: 'compile-title',
      placeholder: 'Agreement Title (e.g. Studio Equipment Lease)',
      value: 'Custom Commercial Lease & SLA',
    }) as HTMLInputElement;
    const textArea = el('textarea', {
      className: 'modal-textarea',
      id: 'compile-text',
      placeholder: 'Paste legal clauses here...',
      textContent: SAMPLE_UNFAIR_CONTRACT,
    }) as HTMLTextAreaElement;
    const modeSelect = el(
      'select',
      { className: 'modal-input', id: 'compile-mode' },
      el('option', { value: 'heuristic', textContent: 'Deterministic Legal AST Parser (Zero-Key / Offline)' }),
      el('option', { value: 'gemini', textContent: 'Gemini 4 Hydrogen (Structured AST Extraction)' }),
    ) as HTMLSelectElement;
    const keyInput = el('input', {
      className: 'modal-input',
      id: 'compile-key',
      type: 'password',
      placeholder: 'Enter Gemini API key (optional)',
    }) as HTMLInputElement;

    const privacyBadge = el('span', {
      className: 'pill pill-emerald',
      id: 'compile-privacy-badge',
      textContent: 'Offline Local Mode: Data stays on this device',
    });

    const updatePrivacyBadge = () => {
      if (modeSelect.value === 'gemini') {
        privacyBadge.className = 'pill pill-amber';
        privacyBadge.textContent = 'Cloud LLM Mode: Text is sent to Gemini API — redact PII first';
      } else {
        privacyBadge.className = 'pill pill-emerald';
        privacyBadge.textContent = 'Offline Local Mode: Data stays on this device';
      }
    };
    modeSelect.addEventListener('change', updatePrivacyBadge);

    const autoRedactCheckbox = el('input', {
      type: 'checkbox',
      id: 'auto-redact-pii',
      checked: this.autoRedactPii,
      onChange: () => {
        this.autoRedactPii = autoRedactCheckbox.checked;
      },
    }) as HTMLInputElement;

    const redactBtn = el('button', {
      className: 'btn btn-sm btn-amber',
      id: 'btn-redact-pii',
      textContent: 'Redact PII',
      onClick: () => {
        const res = redactPiiText(textArea.value);
        textArea.value = res.redacted;
        const noticeSlot = slot.querySelector('#compile-pii-notice');
        if (noticeSlot) {
          noticeSlot.textContent =
            res.count > 0
              ? `Scrubbed ${res.count} PII token(s) locally before compilation.`
              : 'No email, phone, SSN, PAN, Aadhaar, or card patterns detected.';
        }
      },
    });

    const fileInput = el('input', {
      type: 'file',
      accept: '.txt,.md,.pdf,text/plain,text/markdown,application/pdf',
      className: 'hidden-input',
    }) as HTMLInputElement;

    const dropZone = el(
      'div',
      { className: 'drop-zone', id: 'file-drop-zone' },
      el('strong', { textContent: 'Drop .txt, .md, or .pdf contract here' }),
      ' or click to browse (100 KB extracted-text cap)',
      fileInput,
    );

    const handleFile = async (file: File) => {
      this.compileError = '';
      this.compileWarning = '';
      try {
        const res = await extractContractFromFile(file);
        textArea.value = res.text;
        titleInput.value = file.name.replace(/\.[^.]+$/, '');
        if (res.warning) {
          this.compileWarning = res.warning;
          this.renderModal();
        }
      } catch (err) {
        this.compileError = err instanceof Error ? err.message : String(err);
        this.renderModal();
      }
    };

    dropZone.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      if (f) void handleFile(f);
    });
    dropZone.addEventListener('dragover', (e: DragEvent) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e: DragEvent) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const f = e.dataTransfer?.files?.[0];
      if (f) void handleFile(f);
    });

    slot.appendChild(
      el(
        'div',
        { className: 'modal-backdrop' },
        el(
          'div',
          { className: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Compile Contract Text into Executable AST' },
          el(
            'div',
            { styles: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
            el(
              'div',
              {},
              el('div', { styles: { fontSize: '15px', fontWeight: '700' }, textContent: 'Compile Contract Text into Executable AST' }),
              el('div', {
                styles: { fontSize: '11.5px', color: 'var(--text-secondary)' },
                textContent: 'Extracts clauses, typed variables, grounded citation offsets, and state transitions.',
              }),
            ),
            closeBtn,
          ),
          dropZone,
          el(
            'div',
            { styles: { display: 'flex', gap: '8px', alignItems: 'center' } },
            titleInput,
            el('button', {
              className: 'btn',
              id: 'btn-load-unfair-sample',
              textContent: 'Load Sample Unfair Contract',
              onClick: () => {
                textArea.value = SAMPLE_UNFAIR_CONTRACT;
              },
            }),
          ),
          textArea,
          el(
            'div',
            { className: 'privacy-row' },
            privacyBadge,
            el(
              'div',
              { styles: { display: 'flex', alignItems: 'center', gap: '8px' } },
              el('label', { className: 'pii-label', for: 'auto-redact-pii' }, autoRedactCheckbox, 'Auto-redact PII before compile'),
              redactBtn,
            ),
          ),
          el('div', { id: 'compile-pii-notice', styles: { fontSize: '11px', color: 'var(--amber)' } }),
          el(
            'div',
            { styles: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } },
            el(
              'div',
              {},
              el('div', { styles: { fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }, textContent: 'Compiler Backend' }),
              modeSelect,
            ),
            el(
              'div',
              {},
              el('div', { styles: { fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }, textContent: 'Gemini API Key (Optional)' }),
              keyInput,
            ),
          ),
          this.compileError
            ? el('div', {
                className: 'pill pill-crimson',
                styles: { borderRadius: '7px', padding: '7px', whiteSpace: 'normal' },
                textContent: this.compileError,
              })
            : null,
          this.compileWarning
            ? el('div', {
                className: 'pill pill-amber',
                styles: { borderRadius: '7px', padding: '7px', whiteSpace: 'normal' },
                textContent: this.compileWarning,
              })
            : null,
          el(
            'div',
            { styles: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
            el('button', {
              className: 'btn',
              textContent: 'Cancel',
              onClick: () => {
                this.modalKind = 'none';
                this.renderModal();
              },
            }),
            el('button', {
              className: 'btn btn-primary',
              disabled: this.compiling,
              textContent: this.compiling ? 'Compiling AST...' : 'Compile & Simulate →',
              onClick: () => void this.handleCompileSubmit(titleInput.value, textArea.value, modeSelect.value, keyInput.value),
            }),
          ),
        ),
      ),
    );
  }

  private async handleCompileSubmit(
    title: string,
    rawText: string,
    mode: string,
    apiKey: string,
  ): Promise<void> {
    this.compiling = true;
    this.compileError = '';
    this.compileWarning = '';
    this.renderModal();

    const textToSend = this.autoRedactPii ? redactPiiText(rawText).redacted : rawText;

    try {
      const resp = await fetch('/api/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title || 'Custom Compiled Agreement',
          rawText: textToSend,
          mode: mode || 'heuristic',
          apiKey: apiKey || undefined,
          jurisdiction: this.jurisdiction,
        }),
      });
      const data = (await resp.json()) as LoadedContract & { error?: string; warning?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'Compilation failed');
      }
      this.contracts.unshift({
        contract: data.contract,
        analysis: data.analysis,
        defaultEval: data.defaultEval,
      });
      this.modalKind = 'none';
      this.compiling = false;
      this.selectContract(data.contract.id);
    } catch (err) {
      this.compiling = false;
      this.compileError = err instanceof Error ? err.message : String(err);
      this.renderModal();
    }
  }

  private printLegalBrief(): void {
    const entry = this.getCurrent();
    const container = document.getElementById('print-brief');
    if (!entry || !this.evaluation || !container) return;
    clearEl(container);

    const ev = this.evaluation;
    const { contract, analysis } = entry;
    const jMeta = JURISDICTIONS.find((j) => j.id === ev.jurisdiction);

    container.appendChild(
      el(
        'div',
        { className: 'pb-header' },
        el('h1', { styles: { margin: '0 0 4px', fontSize: '18pt' }, textContent: `ClauseSim Legal Risk Brief — ${contract.title}` }),
        el('div', {
          styles: { fontSize: '10pt', color: '#475569' },
          textContent: `Generated ${new Date().toLocaleString()} | Category: ${contract.category} | Statutory Overlay: ${jMeta?.label ?? 'None'} | Compiler: ${contract.compiledBy}`,
        }),
      ),
    );

    container.appendChild(
      el(
        'div',
        { className: 'pb-disclaimer' },
        el('strong', { textContent: 'Non-Legal-Advice Disclaimer: ' }),
        'ClauseSim provides deterministic mathematical and formal state-machine simulation for educational and pre-negotiation analysis only. This brief does not constitute legal advice or establish an attorney-client relationship. Consult qualified counsel before executing or disputing any contract.',
      ),
    );

    const graphSvg = this.graph?.exportPrintableSvg();
    if (graphSvg) {
      container.appendChild(
        el(
          'div',
          { className: 'pb-section' },
          el('h2', { textContent: `Active State Machine (${ev.activeStateId})` }),
          el('div', { className: 'pb-graph-box' }, graphSvg),
        ),
      );
    }

    const ledgerRows = ev.ledger.map((item) =>
      el(
        'tr',
        {},
        el('td', { textContent: item.clauseRef }),
        el('td', { textContent: item.label }),
        el('td', { textContent: `${item.formulaDisplay} → ${item.resolvedEquation}` }),
        el('td', { textContent: `$${item.amount.toLocaleString('en-US')}` }),
        el('td', {
          textContent: item.statutoryOverride
            ? `OVERRIDDEN ($${item.statutoryOverride.enforceableAmount.toLocaleString('en-US')} via ${item.statutoryOverride.citation})`
            : 'Enforceable',
        }),
      ),
    );

    container.appendChild(
      el(
        'div',
        { className: 'pb-section' },
        el('h2', {
          textContent: `Financial Exposure Ledger — Contractual: ${fmtMoney(ev.contractualExposure)} | Enforceable: ${fmtMoney(ev.enforceableExposure)}`,
        }),
        el(
          'table',
          { className: 'pb-table' },
          el(
            'thead',
            {},
            el(
              'tr',
              {},
              el('th', { textContent: 'Clause' }),
              el('th', { textContent: 'Effect' }),
              el('th', { textContent: 'Resolved Equation' }),
              el('th', { textContent: 'Contractual' }),
              el('th', { textContent: 'Statutory Status' }),
            ),
          ),
          el('tbody', {}, ...ledgerRows),
        ),
      ),
    );

    if (this.activeRedlineIds.size > 0) {
      const activeRedlines = contract.clauses.filter((c) => c.redline && this.activeRedlineIds.has(c.redline.id));
      container.appendChild(
        el(
          'div',
          { className: 'pb-section' },
          el('h2', { textContent: `Active Fair Counter-Proposal Redline Diff (${activeRedlines.length})` }),
          ...activeRedlines.map((c) =>
            el(
              'div',
              { styles: { marginBottom: '8px' } },
              el('strong', { textContent: `${c.ref} (${c.title}): ` }),
              el('div', { styles: { color: '#b91c1c' }, textContent: `- Baseline: ${c.rawText}` }),
              el('div', { styles: { color: '#047857' }, textContent: `+ Proposed: ${c.redline!.proposedText}` }),
            ),
          ),
        ),
      );
    }

    container.appendChild(
      el(
        'div',
        { className: 'pb-section' },
        el('h2', { textContent: `Detected Anomalies & Witness Counterexamples (${analysis.anomalies.length})` }),
        ...analysis.anomalies.map((a) =>
          el(
            'div',
            { styles: { marginBottom: '8px' } },
            el('strong', { textContent: `[${a.type.toUpperCase()}] ${a.title} — Witness Impact: ${fmtMoney(a.impactAtWitness)}` }),
            el('div', { textContent: a.explanation }),
            el('div', {
              styles: { fontFamily: 'monospace', fontSize: '8.5pt', color: '#475569' },
              textContent: `Witness Inputs: ${JSON.stringify(a.witnessInputs)}`,
            }),
          ),
        ),
      ),
    );

    window.print();
  }

  private exportAudit(): void {
    const entry = this.getCurrent();
    if (!entry || !this.evaluation) return;
    const report = {
      generatedAt: new Date().toISOString(),
      contract: entry.contract,
      verificationAnalysis: entry.analysis,
      currentSimulation: this.evaluation,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${entry.contract.id}-audit.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

const mount = document.getElementById('app');
if (mount) {
  new ClauseSimApp(mount);
}
