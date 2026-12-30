import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { SAMPLE_CONTRACTS } from './contracts.ts';
import {
  analyzeContract,
  evaluateContract,
  evaluateExpr,
  evaluateTimeline,
  findSafePath,
  getAstDepth,
  getDefaultInputs,
  MAX_AST_DEPTH,
  MAX_RULES,
  MAX_SWEEP_STATES,
  MAX_VARIABLES,
  sweep2D,
  verifyContractCitations,
} from './engine.ts';
import { compileHeuristicContract, validateContractAST } from './compiler.ts';
import {
  COMPILE_RATE_LIMIT_PER_MIN,
  createClauseSimServer,
  MAX_CUSTOM_CONTRACTS,
  MAX_POST_BYTES,
  POST_RATE_LIMIT_PER_MIN,
  safeJsonParse,
} from './index.ts';
import type { ContractAST, ExprNode } from '../../shared/schema.ts';

describe('ClauseSim Deterministic Rule Engine (Phase 1 & Phase 2)', () => {
  it('evaluates Residential Lease Clause 4.2 + Clause 11.8 interaction deterministically', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const res = evaluateContract(lease, {
      monthlyRent: 2800,
      securityDeposit: 2800,
      daysEarlyTermination: 14,
      noticeDaysGiven: 20,
      rentPaidDaysLate: 0,
      relocationReason: 'none',
    });

    assert.ok(res.activeClauseRefs.includes('Clause 4.2'));
    assert.ok(res.activeClauseRefs.includes('Clause 11.8'));
    assert.equal(res.activeStateId, 'holdover_trap');
    assert.equal(res.activeConflicts.length, 1);
    assert.equal(res.contractualExposure, 12600);
    assert.equal(res.enforceableExposure, 12600);
  });

  it('waives lease termination fees under SCRA military orders', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const res = evaluateContract(lease, {
      monthlyRent: 2800,
      securityDeposit: 2800,
      daysEarlyTermination: 14,
      noticeDaysGiven: 10,
      rentPaidDaysLate: 0,
      relocationReason: 'military_scra',
    });

    assert.equal(res.activeStateId, 'clean_exit');
    assert.equal(res.netFinancialExposure, -2800);
  });

  it('detects unpaid IP trap and forced-work deadlock in Freelance MSA', () => {
    const msa = SAMPLE_CONTRACTS.find((c) => c.id === 'freelance-msa')!;
    const analysis = analyzeContract(msa);
    assert.ok(analysis.anomalies.some((a) => a.type === 'predatory_trap'));
    assert.ok(analysis.anomalies.some((a) => a.type === 'deadlock'));
    assert.ok(analysis.statesChecked <= MAX_SWEEP_STATES);

    const res = evaluateContract(msa, {
      ...getDefaultInputs(msa),
      clientPaymentDaysLate: 45,
      workSuspended: true,
    });
    assert.equal(res.activeStateId, 'dispute_deadlock');
  });

  it('detects 7-day deletion vs 30-day export deadlock in Enterprise SaaS Terms', () => {
    const saas = SAMPLE_CONTRACTS.find((c) => c.id === 'saas-enterprise')!;
    const analysis = analyzeContract(saas);
    assert.ok(analysis.anomalies.some((a) => a.type === 'deadlock' && a.involvedClauseRefs.includes('Clause 14.1')));
  });

  it('detects interstate move coverage void in Insurance Policy', () => {
    const ins = SAMPLE_CONTRACTS.find((c) => c.id === 'insurance-policy')!;
    const res = evaluateContract(ins, {
      claimAmount: 14000,
      deductible: 1000,
      daysToReport: 2,
      movedStates: true,
      addressUpdatedWithin14Days: false,
      rideshareAppActive: false,
    });
    assert.equal(res.activeStateId, 'total_forfeiture');
    assert.ok(res.activeConflicts.some((c) => c.clauseA === 'Clause 2.3' || c.clauseB === 'Clause 2.3'));
  });

  it('verifies grounded citations across all built-in and heuristic compiled contracts, and flags ungrounded ones', () => {
    for (const c of SAMPLE_CONTRACTS) {
      for (const cl of c.clauses) {
        assert.equal(cl.citationGrounded, true, `${c.id} ${cl.ref} should have grounded citation: ${cl.citationWarning}`);
      }
    }

    const custom = compileHeuristicContract(
      `Clause 2.1 Late Fee: Any payment more than 10 days late incurs a $250 penalty.
Clause 4.2 Early Exit: Early termination requires a 2 months fee unless 45 days notice is given.
Clause 8.1 Deposit Return: Landlord returns $2000 deposit upon move-out.`,
      'Custom Test Lease',
    );
    assert.equal(custom.clauses.length, 3);
    assert.ok(custom.clauses.every((cl) => cl.citationGrounded === true));

    // Mutate sourceQuote / AST literal to verify Ungrounded Citation detection
    const broken: ContractAST = {
      ...custom,
      clauses: [
        {
          ...custom.clauses[0],
          conditionAST: { kind: 'binary', op: '>', left: { kind: 'var', name: 'daysPaymentLate' }, right: { kind: 'literal', value: 999 } },
        },
      ],
    };
    const verifiedBroken = verifyContractCitations(broken);
    assert.equal(verifiedBroken.clauses[0].citationGrounded, false);
    assert.ok(verifiedBroken.clauses[0].citationWarning?.includes('999'));
  });

  it('evaluates 2D penalty cliff heatmap sweep within MAX_SWEEP_STATES', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const res = sweep2D(lease, getDefaultInputs(lease), 'daysEarlyTermination', 'noticeDaysGiven', 12);
    assert.equal(res.xValues.length, 12);
    assert.equal(res.yValues.length, 12);
    assert.equal(res.grid.length, 144);
    assert.ok(res.cliffCount > 0, 'Lease 2D sweep should identify penalty cliff cells');
    assert.ok(res.maxExposure > res.minExposure);
  });

  it('evaluates timeline compounding penalties and flags temporal cure-window deadlocks', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const leaseTl = evaluateTimeline(lease, { ...getDefaultInputs(lease), rentPaidDaysLate: 10 });
    assert.ok(leaseTl);
    assert.ok(leaseTl.compoundingPenalty > 0, 'Late rent should accrue daily compounding penalty');

    const msa = SAMPLE_CONTRACTS.find((c) => c.id === 'freelance-msa')!;
    const msaTl = evaluateTimeline(msa, getDefaultInputs(msa));
    assert.ok(msaTl);
    assert.ok(
      msaTl.temporalDeadlocks.some((td) => td.clauseRef === 'Clause 12.2'),
      'Freelance MSA 5d cure vs 7d delivery lead time should trigger temporal deadlock',
    );
  });

  it('applies statutory overrides across California, New York, EU Consumer, and Indian Contract Act (1872)', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const msa = SAMPLE_CONTRACTS.find((c) => c.id === 'freelance-msa')!;
    const saas = SAMPLE_CONTRACTS.find((c) => c.id === 'saas-enterprise')!;

    // California: voids deposit forfeiture + caps liquidated penalties
    const caLease = evaluateContract(lease, getDefaultInputs(lease), 'california');
    assert.ok(caLease.enforceableExposure < caLease.contractualExposure);
    assert.ok(caLease.statutoryOverrides.some((o) => o.citation.includes('1950.5')));

    // New York: voids Freelance unpaid IP capture + suspension breach penalty
    const nyMsa = evaluateContract(msa, { ...getDefaultInputs(msa), clientPaymentDaysLate: 45, workSuspended: true }, 'new_york');
    assert.ok(nyMsa.enforceableExposure < nyMsa.contractualExposure);
    assert.ok(nyMsa.statutoryOverrides.some((o) => o.citation.includes('191-d')));

    // EU Consumer: protects SaaS auto-renewal with >=30d notice
    const euSaas = evaluateContract(saas, { ...getDefaultInputs(saas), cancelNoticeDays: 45 }, 'eu_consumer');
    assert.ok(euSaas.enforceableExposure < euSaas.contractualExposure);
    assert.ok(euSaas.statutoryOverrides.some((o) => o.citation.includes('93/13/EEC')));

    // Indian Contract Act (1872): Section 74 penalty cap + deposit protection
    const inLease = evaluateContract(lease, getDefaultInputs(lease), 'india_contract_act');
    assert.ok(inLease.enforceableExposure < inLease.contractualExposure);
    assert.ok(inLease.statutoryOverrides.some((o) => o.citation.includes('1872')));
  });

  it('applies Fair Counter-Proposal redlines to lower exposure', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const base = evaluateContract(lease, getDefaultInputs(lease), 'none', []);
    const redlined = evaluateContract(lease, getDefaultInputs(lease), 'none', ['rl_lease_4_2', 'rl_lease_11_8']);
    assert.ok(redlined.contractualExposure < base.contractualExposure);
  });

  it('solves Goal-Seek Safe Path for both feasible and infeasible bounds', () => {
    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const feasible = findSafePath(lease, getDefaultInputs(lease), 0, 'none');
    assert.equal(feasible.feasible, true);
    assert.ok((feasible.bestEnforceableExposure ?? 1) <= 0);
    assert.ok(feasible.changedVariables.length > 0);
    assert.ok(feasible.statesEvaluated <= MAX_SWEEP_STATES);

    const infeasible = findSafePath(lease, getDefaultInputs(lease), -999999, 'none');
    assert.equal(infeasible.feasible, false);
    assert.ok(infeasible.message.includes('No safe path within bounds'));
  });

  it('enforces AST depth cap of 32', () => {
    let expr: ExprNode = { kind: 'literal', value: 1 };
    for (let i = 0; i < MAX_AST_DEPTH + 2; i++) {
      expr = { kind: 'unary', op: 'neg', arg: expr };
    }
    assert.throws(() => getAstDepth(expr), /AST depth exceeded/);

    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const badAst = {
      ...lease,
      clauses: [{ ...lease.clauses[0], conditionAST: expr }],
    };
    assert.throws(() => validateContractAST(badAst), /Invalid or too-deep/);
  });

  it('enforces HTTP 100 KB POST body limit, security headers, path traversal block, and new endpoints', async () => {
    const server = createClauseSimServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3005;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Security headers + statutes endpoint
      const statResp = await fetch(`${base}/api/statutes`);
      assert.equal(statResp.status, 200);
      assert.ok(statResp.headers.get('content-security-policy')?.includes("script-src 'self'"));
      assert.equal(statResp.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(statResp.headers.get('x-frame-options'), 'DENY');

      // Path traversal blocked (using raw http.request so client URL parser doesn't normalize '..' away)
      const travStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: '/../server/src/index.ts', method: 'GET' }, (r) => {
          r.resume();
          resolve(r.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
      assert.equal(travStatus, 403);

      // 100 KB POST body cap enforced on /api/evaluate, /api/sweep2d, /api/goalseek, /api/compile
      const oversized = JSON.stringify({ padding: 'x'.repeat(MAX_POST_BYTES + 1024) });
      for (const ep of ['/api/evaluate', '/api/sweep2d', '/api/goalseek', '/api/compile']) {
        const resp = await fetch(`${base}${ep}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: oversized,
        });
        assert.equal(resp.status, 413, `${ep} should reject >100KB payload with 413`);
      }

      // Sweep2D & GoalSeek valid responses
      const sw = await fetch(`${base}/api/sweep2d`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: 'residential-lease',
          varX: 'daysEarlyTermination',
          varY: 'noticeDaysGiven',
          gridSize: 10,
        }),
      });
      assert.equal(sw.status, 200);
      const swData = (await sw.json()) as { grid: unknown[] };
      assert.equal(swData.grid.length, 100);

      const gs = await fetch(`${base}/api/goalseek`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contractId: 'residential-lease',
          maxExposure: 0,
          jurisdiction: 'california',
        }),
      });
      assert.equal(gs.status, 200);
      const gsData = (await gs.json()) as { feasible: boolean };
      assert.equal(gsData.feasible, true);

      // Liveness (/healthz) and Readiness (/readyz) probes
      const hz = await fetch(`${base}/healthz`);
      assert.equal(hz.status, 200);
      const rz = await fetch(`${base}/readyz`);
      assert.equal(rz.status, 200);
      server.setShuttingDown?.(true);
      const rzDown = await fetch(`${base}/readyz`);
      assert.equal(rzDown.status, 503);
      server.setShuttingDown?.(false);

      // Rate-limit headers emitted on POST
      assert.ok(Number(gs.headers.get('x-ratelimit-limit')) === POST_RATE_LIMIT_PER_MIN);
      assert.ok(Number(gs.headers.get('x-ratelimit-remaining')) >= 0);
      assert.ok(Number(gs.headers.get('x-ratelimit-reset')) > 0);

      // Compile always generates isolated custom-* ID (never overwrites built-in contracts)
      const compResp = await fetch(`${base}/api/compile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Built-in Override Attempt',
          rawText: 'Clause 1.1 Late Fee: Any payment more than 5 days late incurs a $200 fee.',
        }),
      });
      assert.equal(compResp.status, 200);
      const compData = (await compResp.json()) as { contract: { id: string } };
      assert.ok(compData.contract.id.startsWith('custom-'));
      const builtInCheck = await (await fetch(`${base}/api/contracts/residential-lease`)).json() as {
        contract: { title: string };
      };
      assert.equal(builtInCheck.contract.title, 'Apex Urban Lofts Residential Lease');
      assert.ok(MAX_CUSTOM_CONTRACTS === 25);
    } finally {
      server.close();
    }
  });

  it('guards division by zero, non-finite arithmetic, and MAX_RULES / MAX_VARIABLES limits', () => {
    const divZero = evaluateExpr(
      { kind: 'binary', op: '/', left: { kind: 'literal', value: 100 }, right: { kind: 'literal', value: 0 } },
      {},
    );
    assert.equal(divZero, 0);

    const nanInput = evaluateExpr(
      { kind: 'binary', op: '+', left: { kind: 'var', name: 'x' }, right: { kind: 'literal', value: 50 } },
      { x: Number.NaN },
    );
    assert.equal(nanInput, 50);

    const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
    const tooManyRules: ContractAST = {
      ...lease,
      clauses: Array.from({ length: MAX_RULES + 1 }, (_, i) => ({ ...lease.clauses[0], id: `c_${i}` })),
    };
    assert.throws(() => evaluateContract(tooManyRules, {}), /MAX_RULES/);

    const tooManyVars: ContractAST = {
      ...lease,
      variables: Array.from({ length: MAX_VARIABLES + 1 }, (_, i) => ({
        ...lease.variables[0],
        id: `v_${i}`,
      })),
    };
    assert.throws(() => evaluateContract(tooManyVars, {}), /MAX_VARIABLES/);
  });

  it('strips prototype-pollution keys, blocks cross-origin POSTs, sanitizes errors, and exposes cloudLlmEnabled only', async () => {
    const cleaned = safeJsonParse(
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"safe":42}',
    ) as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'prototype'), false);
    assert.equal(cleaned.safe, 42);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);

    const server = createClauseSimServer();
    assert.equal(server.headersTimeout, 10_000);
    assert.equal(server.requestTimeout, 15_000);
    assert.equal(server.keepAliveTimeout, 5_000);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3005;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Strict security headers + cloudLlmEnabled without leaking secret
      const healthResp = await fetch(`${base}/api/health`);
      assert.equal(healthResp.status, 200);
      const csp = healthResp.headers.get('content-security-policy') ?? '';
      assert.ok(csp.includes("style-src 'self'"));
      assert.ok(!csp.includes('unsafe-inline'));
      assert.ok(csp.includes("base-uri 'none'"));
      assert.ok(csp.includes("form-action 'self'"));
      assert.equal(healthResp.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');

      const healthJson = (await healthResp.json()) as Record<string, unknown>;
      assert.equal(typeof healthJson.cloudLlmEnabled, 'boolean');
      assert.equal('GEMINI_API_KEY' in healthJson, false);

      // Cross-origin POST rejected with 403
      const corsResp = await fetch(`${base}/api/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ contractId: 'residential-lease', inputs: {} }),
      });
      assert.equal(corsResp.status, 403);

      // Non-JSON Content-Type rejected with 415
      const ctResp = await fetch(`${base}/api/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'hello',
      });
      assert.equal(ctResp.status, 415);

      // Sanitized 400 error (no stack trace or filesystem paths)
      const badJsonResp = await fetch(`${base}/api/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad-json',
      });
      assert.equal(badJsonResp.status, 400);
      const errText = await badJsonResp.text();
      assert.ok(!errText.includes('at ') && !errText.includes('C:\\') && !errText.includes('/server/'));
    } finally {
      server.close();
    }
  });

  it('enforces per-IP 429 rate limits on /api/compile and other POST endpoints', async () => {
    const server = createClauseSimServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3005;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Exhaust /api/compile (20 req/min)
      for (let i = 0; i < COMPILE_RATE_LIMIT_PER_MIN; i++) {
        const r = await fetch(`${base}/api/compile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawText: 'short' }),
        });
        assert.equal(r.status, 400);
      }
      const compileLimited = await fetch(`${base}/api/compile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: 'short' }),
      });
      assert.equal(compileLimited.status, 429);

      // Exhaust general POST route (120 req/min)
      for (let i = 0; i < POST_RATE_LIMIT_PER_MIN; i++) {
        const r = await fetch(`${base}/api/evaluate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contractId: 'residential-lease', inputs: {} }),
        });
        assert.equal(r.status, 200);
      }
      const postLimited = await fetch(`${base}/api/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractId: 'residential-lease', inputs: {} }),
      });
      assert.equal(postLimited.status, 429);
    } finally {
      server.close();
    }
  });
});
