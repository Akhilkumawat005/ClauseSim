import { performance } from 'node:perf_hooks';
import { SAMPLE_CONTRACTS } from '../server/src/contracts.ts';
import {
  analyzeContract,
  evaluateContract,
  findSafePath,
  getDefaultInputs,
  sweep1D,
  sweep2D,
} from '../server/src/engine.ts';
import { createClauseSimServer } from '../server/src/index.ts';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

function measure(name: string, iterations: number, fn: () => void): { name: string; p50: number; p95: number; max: number } {
  // Warm up JIT
  for (let i = 0; i < Math.min(5, iterations); i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  return {
    name,
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    max: Math.round(samples[samples.length - 1] * 100) / 100,
  };
}

async function main(): Promise<void> {
  const lease = SAMPLE_CONTRACTS.find((c) => c.id === 'residential-lease')!;
  const defaults = getDefaultInputs(lease);

  const engineRows = [
    measure('evaluateContract (lease)', 200, () => {
      evaluateContract(lease, defaults, 'california');
    }),
    measure('analyzeContract (lease, 375 states)', 25, () => {
      analyzeContract(lease, 'california');
    }),
    measure('sweep1D (16 pts)', 50, () => {
      sweep1D(lease, defaults, 'noticeDaysGiven', 16, 'california');
    }),
    measure('sweep2D (12x12 = 144 cells)', 20, () => {
      sweep2D(lease, defaults, 'daysEarlyTermination', 'noticeDaysGiven', 12, 'california');
    }),
    measure('findSafePath (cap=0)', 15, () => {
      findSafePath(lease, defaults, 0, 'california');
    }),
  ];

  // HTTP before-vs-after: 16 serial POST /api/evaluate vs 1 POST /api/sweep1d
  const srv = createClauseSimServer({ postLimitPerMin: 1000 });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 3005;
  const base = `http://127.0.0.1:${port}`;

  const serialSamples: number[] = [];
  const batchSamples: number[] = [];

  try {
    // Suppress request logs during benchmark burst
    const origLog = console.log;
    console.log = () => {};
    try {
      for (let run = 0; run < 10; run++) {
        const tSerial = performance.now();
        for (let i = 0; i < 16; i++) {
          const xVal = Math.round((120 * i) / 15);
          await fetch(`${base}/api/evaluate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contractId: 'residential-lease',
              inputs: { ...defaults, noticeDaysGiven: xVal },
              jurisdiction: 'california',
            }),
          });
        }
        serialSamples.push(performance.now() - tSerial);

        const tBatch = performance.now();
        await fetch(`${base}/api/sweep1d`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contractId: 'residential-lease',
            inputs: defaults,
            varX: 'noticeDaysGiven',
            points: 16,
            jurisdiction: 'california',
          }),
        });
        batchSamples.push(performance.now() - tBatch);
      }
    } finally {
      console.log = origLog;
    }
  } finally {
    srv.close();
  }

  serialSamples.sort((a, b) => a - b);
  batchSamples.sort((a, b) => a - b);

  console.log(`Node ${process.version} | ${process.platform} ${process.arch}`);
  console.log('\nEngine Benchmarks (ms):');
  for (const r of engineRows) {
    console.log(`- ${r.name}: p50=${r.p50}ms p95=${r.p95}ms max=${r.max}ms`);
  }
  console.log('\n1D Curve HTTP Comparison (10 loopback runs):');
  console.log(`- Before (16 serial POST /api/evaluate): p50=${percentile(serialSamples, 50)}ms p95=${percentile(serialSamples, 95)}ms | 16 reqs/refresh (7.5 refreshes/min quota)`);
  console.log(`- After  (1 batched POST /api/sweep1d):  p50=${percentile(batchSamples, 50)}ms p95=${percentile(batchSamples, 95)}ms | 1 req/refresh (120 refreshes/min quota)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
