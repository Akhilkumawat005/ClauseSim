import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createClauseSimServer } from './index.ts';

function findBrowserBinary(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          path.join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ];

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => {
        if (addr && typeof addr === 'object') resolve(addr.port);
        else reject(new Error('Failed to allocate port'));
      });
    });
  });
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  public pageErrors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number;
        result?: unknown;
        error?: { message?: string };
        method?: string;
        params?: Record<string, unknown>;
      };
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP error'));
          else p.resolve(msg.result);
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params?.exceptionDetails as { text?: string } | undefined;
        this.pageErrors.push(details?.text ?? 'Uncaught runtime exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.pageErrors.push(`Console error: ${JSON.stringify(msg.params.args)}`);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('WebSocket connection to CDP failed')));
    });
    return new CdpClient(ws);
  }

  send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T>(expression: string): Promise<T> {
    const res = (await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result?: { value?: T }; exceptionDetails?: { text?: string } };
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${res.exceptionDetails.text}`);
    }
    return res.result?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  const browserPath = findBrowserBinary();
  if (!browserPath) {
    console.log('[e2e.smoke] SKIPPED: No Chrome or Edge binary found on host machine.');
    process.exit(0);
  }

  const server = createClauseSimServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const appPort = typeof addr === 'object' && addr ? addr.port : 3005;
  const appUrl = `http://127.0.0.1:${appPort}/`;

  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clausesim-cdp-'));
  let browserProc: ChildProcess | null = null;
  let cdp: CdpClient | null = null;

  try {
    browserProc = spawn(
      browserPath,
      [
        '--headless=new',
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );

    let wsUrl = '';
    for (let i = 0; i < 30; i++) {
      try {
        const targets = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()) as Array<{
          type?: string;
          webSocketDebuggerUrl?: string;
        }>;
        const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (pageTarget?.webSocketDebuggerUrl) {
          wsUrl = pageTarget.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // Retry until CDP ready
      }
      await sleep(200);
    }

    if (!wsUrl) {
      console.log('[e2e.smoke] SKIPPED: Headless browser CDP endpoint did not start within timeout.');
      return;
    }

    cdp = await CdpClient.connect(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: appUrl });

    // Wait for initial render
    let rendered = false;
    for (let i = 0; i < 30; i++) {
      const count = await cdp.eval<number>(`document.querySelectorAll('.state-node').length`);
      if (count > 0) {
        rendered = true;
        break;
      }
      await sleep(200);
    }
    assert.ok(rendered, 'Expected .state-node elements to render');

    const edgeCount = await cdp.eval<number>(`document.querySelectorAll('.edge-path').length`);
    assert.ok(edgeCount > 0, 'Expected .edge-path SVG edges to render');

    const initialExposure = await cdp.eval<string>(
      `document.getElementById('contractual-exposure-val')?.textContent ?? ''`,
    );
    assert.ok(initialExposure.includes('12,600'), `Expected initial exposure $12,600, got ${initialExposure}`);

    // Change noticeDaysGiven slider from 20 -> 60 and verify exposure updates
    await cdp.eval<void>(`(() => {
      const inp = document.getElementById('ctrl-noticeDaysGiven');
      inp.value = '60';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(350);

    const updatedExposure = await cdp.eval<string>(
      `document.getElementById('contractual-exposure-val')?.textContent ?? ''`,
    );
    assert.notEqual(updatedExposure, initialExposure, 'Changing slider should update Net Financial Exposure');

    // Reset noticeDaysGiven back to 20, then switch jurisdiction to california
    await cdp.eval<void>(`(() => {
      const inp = document.getElementById('ctrl-noticeDaysGiven');
      inp.value = '20';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(300);

    const preLawEnforceable = await cdp.eval<string>(
      `document.getElementById('enforceable-exposure-val')?.textContent ?? ''`,
    );

    await cdp.eval<void>(`(() => {
      const sel = document.getElementById('jurisdiction-select');
      sel.value = 'california';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(400);

    const postLawEnforceable = await cdp.eval<string>(
      `document.getElementById('enforceable-exposure-val')?.textContent ?? ''`,
    );
    assert.notEqual(
      postLawEnforceable,
      preLawEnforceable,
      'Switching jurisdiction should update enforceable exposure display',
    );

    assert.equal(cdp.pageErrors.length, 0, `Expected 0 page/console errors, got: ${cdp.pageErrors.join('; ')}`);
    console.log('[e2e.smoke] PASS: Headless browser verified graph rendering, slider update, jurisdiction override, and 0 console errors.');
  } finally {
    try {
      await cdp?.send('Browser.close');
    } catch {
      // Ignore if already closed
    }
    cdp?.close();
    if (browserProc && browserProc.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          browserProc?.kill();
          resolve();
        }, 1200);
        browserProc?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      // Best-effort temp profile cleanup on Windows
    }
  }
}

main().catch((err) => {
  console.error('[e2e.smoke] FAILED:', err);
  process.exit(1);
});
