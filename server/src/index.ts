import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { SAMPLE_CONTRACTS } from './contracts.ts';
import {
  analyzeContract,
  evaluateContract,
  findSafePath,
  getDefaultInputs,
  sweep1D,
  sweep2D,
} from './engine.ts';
import { compileContractText, validateContractAST } from './compiler.ts';
import { JURISDICTIONS, STATUTORY_RULES } from '../../shared/statutes.ts';
import type { ContractAST, InputValues, JurisdictionId } from '../../shared/schema.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const CLIENT_DIR = path.resolve(PROJECT_ROOT, 'client');
const SHARED_DIR = path.resolve(PROJECT_ROOT, 'shared');

export const MAX_POST_BYTES = 102_400; // 100 KB strict POST body cap
export const COMPILE_RATE_LIMIT_PER_MIN = 20;
export const POST_RATE_LIMIT_PER_MIN = 120;
export const MAX_CUSTOM_CONTRACTS = 25;

const VALID_JURISDICTIONS = new Set<JurisdictionId>([
  'none',
  'california',
  'new_york',
  'eu_consumer',
  'india_contract_act',
]);

function parseJurisdiction(raw: unknown): JurisdictionId {
  if (typeof raw === 'string' && VALID_JURISDICTIONS.has(raw as JurisdictionId)) {
    return raw as JurisdictionId;
  }
  return 'none';
}

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const contractStore = new Map<string, ContractAST>();
const builtInIds = new Set<string>();
const customOrder: string[] = [];
for (const c of SAMPLE_CONTRACTS) {
  contractStore.set(c.id, c);
  builtInIds.add(c.id);
}

function storeCompiledContract(ast: ContractAST): ContractAST {
  // Never allow untrusted compile payloads to overwrite built-in contract IDs or pollute keys
  const safeId = `custom-${crypto.randomUUID().slice(0, 8)}`;
  const stored: ContractAST = { ...ast, id: safeId };
  contractStore.set(safeId, stored);
  customOrder.push(safeId);
  while (customOrder.length > MAX_CUSTOM_CONTRACTS) {
    const oldest = customOrder.shift();
    if (oldest && !builtInIds.has(oldest)) {
      contractStore.delete(oldest);
    }
  }
  return stored;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload exceeds 100 KB limit.');
  }
}

class BadJsonError extends Error {
  constructor() {
    super('Malformed JSON payload.');
  }
}

class ValidationError extends Error {
  constructor(safeMessage: string) {
    super(safeMessage);
  }
}

export function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw || '{}', (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return undefined;
      }
      return value;
    });
  } catch {
    throw new BadJsonError();
  }
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    ...(extraHeaders ?? {}),
  });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers['content-length'] ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_POST_BYTES) {
      reject(new PayloadTooLargeError());
      req.resume();
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let rejected = false;
    req.on('data', (chunk: Buffer) => {
      if (rejected) return;
      size += chunk.length;
      if (size > MAX_POST_BYTES) {
        rejected = true;
        reject(new PayloadTooLargeError());
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!rejected) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => {
      if (!rejected) reject(new BadJsonError());
    });
  });
}

function isSameOriginAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser CLI / direct server requests without Origin
  if (origin === 'null') return false;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
    return false;
  }
  const hostHeader = req.headers.host;
  if (!hostHeader) return false;
  return originUrl.host.toLowerCase() === hostHeader.toLowerCase();
}

function hasJsonContentType(req: http.IncomingMessage): boolean {
  const ct = req.headers['content-type'];
  if (typeof ct !== 'string') return false;
  const mime = ct.split(';')[0].trim().toLowerCase();
  return mime === 'application/json';
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function sanitizeLogPath(rawPath: string): string {
  return rawPath.replace(/[\x00-\x1f\x7f]/g, '').replace(/%0[ad]/gi, '').slice(0, 200);
}

function createRateLimiter(opts: ServerOptions = {}) {
  const compileLimit =
    typeof opts.compileLimitPerMin === 'number' && Number.isFinite(opts.compileLimitPerMin) && opts.compileLimitPerMin > 0
      ? Math.floor(opts.compileLimitPerMin)
      : COMPILE_RATE_LIMIT_PER_MIN;
  const postLimit =
    typeof opts.postLimitPerMin === 'number' && Number.isFinite(opts.postLimitPerMin) && opts.postLimitPerMin > 0
      ? Math.floor(opts.postLimitPerMin)
      : POST_RATE_LIMIT_PER_MIN;
  const compileBuckets = new Map<string, RateBucket>();
  const postBuckets = new Map<string, RateBucket>();

  return (
    ip: string,
    isCompile: boolean,
  ): { allowed: boolean; retryAfterSec: number; limit: number; remaining: number; resetSec: number } => {
    const now = Date.now();
    const map = isCompile ? compileBuckets : postBuckets;
    const limit = isCompile ? compileLimit : postLimit;

    if (map.size > 5000) {
      for (const [k, b] of map.entries()) {
        if (b.resetAt <= now) map.delete(k);
      }
    }

    const existing = map.get(ip);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + 60_000;
      map.set(ip, { count: 1, resetAt });
      return {
        allowed: true,
        retryAfterSec: 0,
        limit,
        remaining: Math.max(0, limit - 1),
        resetSec: Math.ceil(resetAt / 1000),
      };
    }

    const resetSec = Math.ceil(existing.resetAt / 1000);
    if (existing.count >= limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
        limit,
        remaining: 0,
        resetSec,
      };
    }
    existing.count += 1;
    return {
      allowed: true,
      retryAfterSec: 0,
      limit,
      remaining: Math.max(0, limit - existing.count),
      resetSec,
    };
  };
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.ts': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function isPathInside(targetPath: string, rootDir: string): boolean {
  const resolved = path.resolve(targetPath);
  return resolved === rootDir || resolved.startsWith(rootDir + path.sep);
}

function serveStaticOrTS(res: http.ServerResponse, reqPath: string, headOnly = false): void {
  let decoded = reqPath;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    res.end();
    return;
  }

  if (decoded.includes('..') || decoded.includes('\0')) {
    res.writeHead(403, SECURITY_HEADERS);
    res.end();
    return;
  }

  const safePath = path.posix.normalize(decoded);
  let filePath: string;

  if (safePath === '/' || safePath === '/index.html') {
    filePath = path.resolve(CLIENT_DIR, 'index.html');
  } else if (safePath.startsWith('/shared/')) {
    filePath = path.resolve(SHARED_DIR, safePath.slice('/shared/'.length));
  } else if (safePath.startsWith('/src/')) {
    filePath = path.resolve(CLIENT_DIR, safePath.slice(1));
  } else {
    filePath = path.resolve(CLIENT_DIR, safePath.slice(1));
  }

  if (!isPathInside(filePath, CLIENT_DIR) && !isPathInside(filePath, SHARED_DIR)) {
    res.writeHead(403, SECURITY_HEADERS);
    res.end();
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const indexFallback = path.resolve(CLIENT_DIR, 'index.html');
    if (fs.existsSync(indexFallback) && !safePath.endsWith('.ts') && !safePath.endsWith('.js')) {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(headOnly ? undefined : fs.readFileSync(indexFallback));
      return;
    }
    res.writeHead(404, SECURITY_HEADERS);
    res.end();
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

  if (ext === '.ts') {
    const rawTs = fs.readFileSync(filePath, 'utf8');
    const js = stripTypeScriptTypes(rawTs, { mode: 'strip' });
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
    });
    res.end(headOnly ? undefined : js);
    return;
  }

  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
  });
  res.end(headOnly ? undefined : fs.readFileSync(filePath));
}

function resolveAstFromBody(body: { contractId?: string; contract?: unknown }): ContractAST | undefined {
  if (body.contract !== undefined) {
    try {
      return validateContractAST(body.contract);
    } catch {
      throw new ValidationError('Invalid contract AST structure or limits exceeded.');
    }
  }
  if (typeof body.contractId === 'string') {
    return contractStore.get(body.contractId);
  }
  return undefined;
}

export interface ServerOptions {
  compileLimitPerMin?: number;
  postLimitPerMin?: number;
}

export function createClauseSimServer(opts: ServerOptions = {}): http.Server & { setShuttingDown?: (val: boolean) => void } {
  const checkRateLimit = createRateLimiter(opts);
  let isShuttingDown = false;

  const server = http.createServer(async (req, res) => {
    const startMs = Date.now();
    const method = req.method ?? 'GET';
    const rawReqPath = (req.url ?? '/').split('?')[0];

    res.on('finish', () => {
      const durationMs = Date.now() - startMs;
      // Safe telemetry: log ONLY sanitized method, route, status code, and duration (no payloads, keys, or CRLF)
      console.log(`${method} ${sanitizeLogPath(rawReqPath)} ${res.statusCode} ${durationMs}ms`);
    });

    if (rawReqPath.includes('..') || /%2e%2e/i.test(rawReqPath) || rawReqPath.includes('\0')) {
      res.writeHead(403, SECURITY_HEADERS);
      res.end('Forbidden');
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL or Host header.' });
      return;
    }
    const pathname = url.pathname;

    try {
      if (method === 'POST') {
        if (!isSameOriginAllowed(req)) {
          sendJson(res, 403, { error: 'Cross-origin POST requests are forbidden.' });
          return;
        }
        if (!hasJsonContentType(req)) {
          sendJson(res, 415, { error: 'Content-Type must be application/json.' });
          return;
        }
        const forwarded =
          process.env.TRUST_PROXY === '1' && typeof req.headers['x-forwarded-for'] === 'string'
            ? req.headers['x-forwarded-for'].split(',')[0].trim()
            : '';
        const clientIp = forwarded || req.socket.remoteAddress || 'unknown';
        const rate = checkRateLimit(clientIp, pathname === '/api/compile');
        res.setHeader('X-RateLimit-Limit', String(rate.limit));
        res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
        res.setHeader('X-RateLimit-Reset', String(rate.resetSec));
        if (!rate.allowed) {
          sendJson(
            res,
            429,
            { error: 'Rate limit exceeded. Please wait before retrying.' },
            { 'Retry-After': String(rate.retryAfterSec) },
          );
          return;
        }
      }

      if ((method === 'GET' || method === 'HEAD') && (pathname === '/api/health' || pathname === '/healthz')) {
        if (method === 'HEAD') {
          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end();
          return;
        }
        sendJson(res, 200, {
          ok: true,
          engine: 'ClauseSim Deterministic AST Rule Engine v2.0',
          contractsLoaded: contractStore.size,
          cloudLlmEnabled: Boolean(process.env.GEMINI_API_KEY),
          maxPostBytes: MAX_POST_BYTES,
        });
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && pathname === '/readyz') {
        if (isShuttingDown) {
          if (method === 'HEAD') {
            res.writeHead(503, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
            res.end();
            return;
          }
          sendJson(res, 503, { ready: false, reason: 'Shutting down' });
          return;
        }
        if (method === 'HEAD') {
          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
          res.end();
          return;
        }
        sendJson(res, 200, { ready: true, contractsLoaded: contractStore.size });
        return;
      }

      if (method === 'GET' && pathname === '/api/statutes') {
        sendJson(res, 200, { jurisdictions: JURISDICTIONS, rules: STATUTORY_RULES });
        return;
      }

      if (method === 'GET' && pathname === '/api/contracts') {
        const jurisdiction = parseJurisdiction(url.searchParams.get('jurisdiction'));
        const list = Array.from(contractStore.values()).map((c) => ({
          contract: c,
          analysis: analyzeContract(c, jurisdiction),
          defaultEval: evaluateContract(c, getDefaultInputs(c), jurisdiction),
        }));
        sendJson(res, 200, { contracts: list });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/contracts/')) {
        let id: string;
        try {
          id = decodeURIComponent(pathname.slice('/api/contracts/'.length));
        } catch {
          sendJson(res, 400, { error: 'Malformed contract identifier.' });
          return;
        }
        const contract = contractStore.get(id);
        if (!contract) {
          sendJson(res, 404, { error: 'Requested contract was not found.' });
          return;
        }
        const jurisdiction = parseJurisdiction(url.searchParams.get('jurisdiction'));
        sendJson(res, 200, {
          contract,
          analysis: analyzeContract(contract, jurisdiction),
          defaultEval: evaluateContract(contract, getDefaultInputs(contract), jurisdiction),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/evaluate') {
        const raw = await readBody(req);
        const body = safeJsonParse(raw) as {
          contractId?: string;
          contract?: unknown;
          inputs?: InputValues;
          jurisdiction?: string;
          activeRedlineIds?: string[];
        };
        const ast = resolveAstFromBody(body);
        if (!ast) {
          sendJson(res, 404, { error: 'Contract AST not found for evaluation.' });
          return;
        }
        const jurisdiction = parseJurisdiction(body.jurisdiction);
        const redlines = Array.isArray(body.activeRedlineIds)
          ? body.activeRedlineIds.filter((x): x is string => typeof x === 'string')
          : [];
        const result = evaluateContract(ast, body.inputs ?? {}, jurisdiction, redlines);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/analyze') {
        const raw = await readBody(req);
        const body = safeJsonParse(raw) as {
          contractId?: string;
          contract?: unknown;
          jurisdiction?: string;
          activeRedlineIds?: string[];
        };
        const ast = resolveAstFromBody(body);
        if (!ast) {
          sendJson(res, 404, { error: 'Contract AST not found for analysis.' });
          return;
        }
        const jurisdiction = parseJurisdiction(body.jurisdiction);
        const redlines = Array.isArray(body.activeRedlineIds)
          ? body.activeRedlineIds.filter((x): x is string => typeof x === 'string')
          : [];
        sendJson(res, 200, analyzeContract(ast, jurisdiction, redlines));
        return;
      }

      if (method === 'POST' && pathname === '/api/sweep1d') {
        const raw = await readBody(req);
        const body = safeJsonParse(raw) as {
          contractId?: string;
          contract?: unknown;
          inputs?: InputValues;
          varX?: string;
          points?: number;
          jurisdiction?: string;
          activeRedlineIds?: string[];
        };
        const ast = resolveAstFromBody(body);
        if (!ast) {
          sendJson(res, 404, { error: 'Contract AST not found for 1D sweep.' });
          return;
        }
        const jurisdiction = parseJurisdiction(body.jurisdiction);
        const redlines = Array.isArray(body.activeRedlineIds)
          ? body.activeRedlineIds.filter((x): x is string => typeof x === 'string')
          : [];
        const result = sweep1D(
          ast,
          body.inputs ?? {},
          typeof body.varX === 'string' ? body.varX : '',
          typeof body.points === 'number' && Number.isFinite(body.points) ? body.points : 16,
          jurisdiction,
          redlines,
        );
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/sweep2d') {
        const raw = await readBody(req);
        const body = safeJsonParse(raw) as {
          contractId?: string;
          contract?: unknown;
          inputs?: InputValues;
          varX?: string;
          varY?: string;
          gridSize?: number;
          jurisdiction?: string;
          activeRedlineIds?: string[];
        };
        const ast = resolveAstFromBody(body);
        if (!ast) {
          sendJson(res, 404, { error: 'Contract AST not found for 2D sweep.' });
          return;
        }
        const jurisdiction = parseJurisdiction(body.jurisdiction);
        const redlines = Array.isArray(body.activeRedlineIds)
          ? body.activeRedlineIds.filter((x): x is string => typeof x === 'string')
          : [];
        const result = sweep2D(
          ast,
          body.inputs ?? {},
          typeof body.varX === 'string' ? body.varX : '',
          typeof body.varY === 'string' ? body.varY : '',
          typeof body.gridSize === 'number' && Number.isFinite(body.gridSize) ? body.gridSize : 12,
          jurisdiction,
          redlines,
        );
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/goalseek') {
        const raw = await readBody(req);
        const body = safeJsonParse(raw) as {
          contractId?: string;
          contract?: unknown;
          inputs?: InputValues;
          maxExposure?: number;
          jurisdiction?: string;
          activeRedlineIds?: string[];
        };
        const ast = resolveAstFromBody(body);
        if (!ast) {
          sendJson(res, 404, { error: 'Contract AST not found for goal-seek.' });
          return;
        }
        const maxExposure =
          typeof body.maxExposure === 'number' && Number.isFinite(body.maxExposure)
            ? body.maxExposure
            : 0;
        const jurisdiction = parseJurisdiction(body.jurisdiction);
        const redlines = Array.isArray(body.activeRedlineIds)
          ? body.activeRedlineIds.filter((x): x is string => typeof x === 'string')
          : [];
        const result = findSafePath(ast, body.inputs ?? {}, maxExposure, jurisdiction, redlines);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/compile') {
        const raw = await readBody(req);
        const body = safeJsonParse(raw) as {
          title?: string;
          rawText?: string;
          mode?: 'auto' | 'gemini' | 'heuristic';
          apiKey?: string;
          jurisdiction?: string;
        };
        if (typeof body.rawText !== 'string' || body.rawText.trim().length < 20) {
          sendJson(res, 400, { error: 'Please provide at least 20 characters of contract text.' });
          return;
        }
        const safeTitle =
          typeof body.title === 'string' && body.title.trim().length > 0
            ? body.title.trim().slice(0, 120)
            : undefined;
        const { ast: rawAst, engineUsed, warning } = await compileContractText(body.rawText, {
          title: safeTitle,
          mode: body.mode,
          apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
        });
        const ast = storeCompiledContract(rawAst);
        const jurisdiction = parseJurisdiction(body.jurisdiction);
        const analysis = analyzeContract(ast, jurisdiction);
        const defaultEval = evaluateContract(ast, getDefaultInputs(ast), jurisdiction);
        sendJson(res, 200, { contract: ast, analysis, defaultEval, engineUsed, warning });
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && pathname === '/favicon.ico') {
        res.writeHead(204, SECURITY_HEADERS);
        res.end();
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        serveStaticOrTS(res, pathname, method === 'HEAD');
        return;
      }

      sendJson(res, 404, { error: 'Endpoint not found.' });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, { error: 'Request payload exceeds 100 KB limit.' });
        return;
      }
      if (err instanceof BadJsonError || err instanceof ValidationError) {
        sendJson(res, 400, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: 'Internal server error.' });
    }
  });

  // Strict HTTP socket timeouts against slowloris / stalled requests
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;

  return Object.assign(server, {
    setShuttingDown(val: boolean) {
      isShuttingDown = val;
    },
  });
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const HOST = process.env.HOST || '127.0.0.1';
  const PORT = Number(process.env.PORT || 3005);
  const server = createClauseSimServer();
  server.listen(PORT, HOST, () => {
    console.log(`ClauseSim Deterministic Engine & UI listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}; draining HTTP listener...`);
    server.setShuttingDown?.(true);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
