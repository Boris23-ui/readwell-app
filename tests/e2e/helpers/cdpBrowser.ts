import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { E2E_TMP_ROOT } from "./env.js";
import {
  killProcessesByCommandLineFragmentSync,
  killProcessTreeSync,
  removeDirWithRetries,
  spawnDirect,
  type ManagedProcess,
} from "./processTree.js";

export interface ViewportSpec {
  width: number;
  height: number;
  mobile?: boolean;
  deviceScaleFactor?: number;
}

export const DESKTOP_VIEWPORT: ViewportSpec = {
  width: 1440,
  height: 900,
  mobile: false,
  deviceScaleFactor: 1,
};

export const TABLET_VIEWPORT: ViewportSpec = {
  width: 768,
  height: 1024,
  mobile: true,
  deviceScaleFactor: 2,
};

export const MOBILE_VIEWPORT: ViewportSpec = {
  width: 375,
  height: 812,
  mobile: true,
  deviceScaleFactor: 2,
};

export interface BrokenImageInfo {
  src: string;
  alt: string;
}

export interface PageAuditResult {
  url: string;
  finalUrl: string;
  viewport: ViewportSpec;
  exceptions: string[];
  consoleErrors: string[];
  logErrors: string[];
  brokenImages: BrokenImageInfo[];
  imageCount: number;
  scrollWidth: number;
  innerWidth: number;
  overflow: boolean;
  bodyText: string;
  screenshotBase64?: string;
}

export function findBrowserExecutable(): string {
  const candidates = [
    process.env.TEST_E2E_BROWSER_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `No supported Chromium/Edge browser found. Checked: ${candidates.join(", ")}`,
  );
}

interface CdpPending {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
}

export class CdpPageSession {
  private readonly ws: WebSocket;
  private readonly proc: ManagedProcess;
  private readonly userDataDir: string;
  private nextId = 1;
  private pending = new Map<number, CdpPending>();
  private eventHandlers = new Map<string, Array<(params: any) => void>>();

  public readonly exceptions: string[] = [];
  public readonly consoleErrors: string[] = [];
  public readonly logErrors: string[] = [];
  public readonly consoleLogs: string[] = [];

  private constructor(
    ws: WebSocket,
    proc: ManagedProcess,
    userDataDir: string,
  ) {
    this.ws = ws;
    this.proc = proc;
    this.userDataDir = userDataDir;

    this.ws.addEventListener("message", (evt: MessageEvent) => {
      try {
        const raw = typeof evt.data === "string" ? evt.data : String(evt.data);
        const msg = JSON.parse(raw);
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(
                new Error(
                  `CDP error (${msg.error.code}): ${msg.error.message}`,
                ),
              );
            } else {
              entry.resolve(msg.result);
            }
          }
        } else if (typeof msg.method === "string") {
          const handlers = this.eventHandlers.get(msg.method);
          if (handlers) {
            for (const h of [...handlers]) h(msg.params);
          }
        }
      } catch {
        // Ignore malformed CDP frame
      }
    });
  }

  static async launch(viewport: ViewportSpec = DESKTOP_VIEWPORT): Promise<CdpPageSession> {
    const exe = findBrowserExecutable();
    fs.mkdirSync(E2E_TMP_ROOT, { recursive: true });
    const userDataDir = path.join(E2E_TMP_ROOT, `cdp-profile-${randomUUID().slice(0, 10)}`);
    fs.mkdirSync(userDataDir, { recursive: true });

    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-features=AutofillAi",
      "--mute-audio",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ];

    const proc = spawnDirect(exe, args);
    try {
      const debugPort = await waitForDevToolsPort(proc, userDataDir, 15_000);
      const wsUrl = await waitForPageWsUrl(debugPort, 10_000);
      const ws = await connectWebSocket(wsUrl, 10_000);
      const session = new CdpPageSession(ws, proc, userDataDir);
      await session.init(viewport);
      return session;
    } catch (err) {
      await cleanupBrowserProcessAndProfile(proc, userDataDir);
      throw err;
    }
  }

  private async init(viewport: ViewportSpec): Promise<void> {
    this.on("Runtime.exceptionThrown", (params) => {
      const text =
        params?.exceptionDetails?.exception?.description ||
        params?.exceptionDetails?.text ||
        JSON.stringify(params);
      this.exceptions.push(String(text));
    });

    this.on("Runtime.consoleAPICalled", (params) => {
      const args = Array.isArray(params?.args)
        ? params.args
            .map((a: any) => a?.value ?? a?.description ?? a?.type ?? "")
            .join(" ")
        : "";
      if (params?.type === "error") {
        this.consoleErrors.push(args);
      } else {
        this.consoleLogs.push(args);
      }
    });

    this.on("Log.entryAdded", (params) => {
      const entry = params?.entry;
      if (entry?.level === "error" && entry?.source !== "intervention") {
        const text = `${entry.source || "log"}: ${entry.text || ""} (${entry.url || ""})`;
        this.logErrors.push(text);
      }
    });

    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Log.enable");
    await this.send("DOM.enable");
    await this.setViewport(viewport);
  }

  on(method: string, handler: (params: any) => void): void {
    const list = this.eventHandlers.get(method) || [];
    list.push(handler);
    this.eventHandlers.set(method, list);
  }

  off(method: string, handler: (params: any) => void): void {
    const list = this.eventHandlers.get(method);
    if (!list) return;
    const filtered = list.filter((h) => h !== handler);
    if (filtered.length > 0) {
      this.eventHandlers.set(method, filtered);
    } else {
      this.eventHandlers.delete(method);
    }
  }

  once(method: string, handler: (params: any) => void): () => void {
    const wrapper = (params: any) => {
      this.off(method, wrapper);
      handler(params);
    };
    this.on(method, wrapper);
    return () => this.off(method, wrapper);
  }

  async send<T = any>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 20_000,
  ): Promise<T> {
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params: params ?? {} });
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout waiting for ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      try {
        this.ws.send(payload);
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async setViewport(viewport: ViewportSpec): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor ?? (viewport.mobile ? 2 : 1),
      mobile: Boolean(viewport.mobile),
    });
  }

  async addInitScript(source: string): Promise<void> {
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source });
  }

  async goto(url: string, options?: { waitUntilNonEmptyMs?: number; settleMs?: number }): Promise<void> {
    let cleanupListener: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const loaded = new Promise<void>((resolve) => {
      const finish = () => {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (cleanupListener) {
          cleanupListener();
          cleanupListener = undefined;
        }
        resolve();
      };
      timer = setTimeout(finish, 15_000);
      cleanupListener = this.once("Page.loadEventFired", finish);
    });

    try {
      await this.send("Page.navigate", { url });
      await loaded;
    } finally {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (cleanupListener) {
        cleanupListener();
        cleanupListener = undefined;
      }
    }

    const waitBodyMs = options?.waitUntilNonEmptyMs ?? 12_000;
    const deadline = Date.now() + waitBodyMs;
    while (Date.now() < deadline) {
      const len = await this.evaluate<number>(
        `document.body ? document.body.innerText.trim().length : 0`,
      );
      if (len > 0) break;
      await sleep(150);
    }

    await sleep(options?.settleMs ?? 500);
  }

  async evaluate<T = any>(expression: string): Promise<T> {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(
        `Runtime.evaluate exception: ${
          res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text
        }`,
      );
    }
    return res?.result?.value as T;
  }

  async waitFor(
    predicateJs: string,
    timeoutMs = 15_000,
    description = "condition",
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await this.evaluate<boolean>(`Boolean(${predicateJs})`).catch(
        () => false,
      );
      if (ok) return;
      await sleep(150);
    }
    const currentUrl = await this.evaluate<string>(`location.href`).catch(() => "");
    const snippet = await this.evaluate<string>(
      `(document.body?.innerText || "").slice(0, 400)`,
    ).catch(() => "");
    throw new Error(
      `Timed out waiting for ${description} after ${timeoutMs}ms (url=${currentUrl})\nBody snippet: ${snippet}`,
    );
  }

  async waitForText(text: string, timeoutMs = 15_000): Promise<void> {
    const target = JSON.stringify(text);
    await this.waitFor(
      `(document.body?.innerText || "").includes(${target})`,
      timeoutMs,
      `text ${target}`,
    );
  }

  async waitForSelector(selector: string, timeoutMs = 15_000): Promise<void> {
    const sel = JSON.stringify(selector);
    await this.waitFor(
      `document.querySelector(${sel}) !== null`,
      timeoutMs,
      `selector ${sel}`,
    );
  }

  async clickSelector(selector: string): Promise<void> {
    await this.waitForSelector(selector, 10_000);
    const sel = JSON.stringify(selector);
    const clicked = await this.evaluate<boolean>(`(() => {
      const el = document.querySelector(${sel});
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.click();
      return true;
    })()`);
    if (!clicked) {
      throw new Error(`Could not click selector: ${selector}`);
    }
    await sleep(250);
  }

  async clickByText(text: string, options?: { exact?: boolean; timeoutMs?: number }): Promise<void> {
    const exact = options?.exact ?? false;
    const timeoutMs = options?.timeoutMs ?? 12_000;
    const target = JSON.stringify(text);

    await this.waitFor(
      `(() => {
        const needle = ${target};
        const nodes = [...document.querySelectorAll('button, a, [role="button"], [role="tab"], [tabindex], div, span')];
        return nodes.some((n) => {
          const t = (n.innerText || n.textContent || '').trim();
          const rect = n.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          return ${exact} ? t === needle : t.includes(needle);
        });
      })()`,
      timeoutMs,
      `clickable text ${target}`,
    );

    await this.evaluate(`(() => {
      const needle = ${target};
      const candidates = [...document.querySelectorAll('button, a, [role="button"], [role="tab"], [tabindex]')];
      let targetEl = candidates.find((n) => {
        const t = (n.innerText || n.textContent || '').trim();
        const r = n.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (${exact} ? t === needle : t.includes(needle));
      });
      if (!targetEl) {
        const all = [...document.querySelectorAll('*')];
        // Pick deepest visible element matching text
        const matches = all.filter((n) => {
          const t = (n.innerText || n.textContent || '').trim();
          const r = n.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (${exact} ? t === needle : t.includes(needle));
        });
        targetEl = matches[matches.length - 1];
      }
      if (!targetEl) throw new Error('Target element disappeared: ' + needle);
      targetEl.scrollIntoView({ block: 'center', inline: 'nearest' });
      targetEl.click();
    })()`);
    await sleep(300);
  }

  async setInputValue(selector: string, value: string): Promise<void> {
    await this.waitForSelector(selector, 10_000);
    const sel = JSON.stringify(selector);
    const val = JSON.stringify(value);
    await this.evaluate(`(() => {
      const el = document.querySelector(${sel});
      if (!el) throw new Error('Input not found');
      el.focus();
      const proto = el.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(el, ${val});
      } else {
        el.value = ${val};
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(150);
  }

  async scrollFullPage(): Promise<void> {
    await this.evaluate(`(async () => {
      const doc = document.documentElement;
      const total = Math.max(doc.scrollHeight, document.body?.scrollHeight || 0);
      const step = Math.max(240, Math.floor(window.innerHeight * 0.75));
      for (let y = 0; y <= total; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 140));
      }
      window.scrollTo(0, total);
      await new Promise((r) => setTimeout(r, 250));
      // Trigger eager load check on any remaining lazy images and wait briefly
      const imgs = [...document.images];
      imgs.forEach((img) => {
        if (img.loading === 'lazy') img.loading = 'eager';
      });
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((res) => {
            const done = () => res(undefined);
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            setTimeout(done, 4000);
          });
        })
      );
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 150));
    })()`);
  }

  async inspectLayoutAndMedia(expectedViewportWidth: number): Promise<{
    scrollWidth: number;
    innerWidth: number;
    overflow: boolean;
    imageCount: number;
    brokenImages: BrokenImageInfo[];
  }> {
    return await this.evaluate(`(() => {
      const imgs = [...document.images];
      const brokenImages = imgs
        .filter((img) => !img.complete || img.naturalWidth === 0)
        .map((img) => ({ src: img.currentSrc || img.getAttribute('src') || '', alt: img.alt || '' }));
      const scrollWidth = Math.ceil(document.documentElement.scrollWidth);
      const innerWidth = Math.ceil(window.innerWidth);
      const overflow = scrollWidth > ${expectedViewportWidth} || innerWidth > ${expectedViewportWidth};
      return {
        scrollWidth,
        innerWidth,
        overflow,
        imageCount: imgs.length,
        brokenImages,
      };
    })()`);
  }

  async captureScreenshotBase64(): Promise<string> {
    const res = await this.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
    });
    return res.data;
  }

  clearErrors(): void {
    this.exceptions.length = 0;
    this.consoleErrors.length = 0;
    this.logErrors.length = 0;
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) {
      await this.send("Browser.close", {}, 500).catch(() => {});
    }
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error("CDP session closed"));
    }
    this.eventHandlers.clear();
    try {
      this.ws.close();
    } catch {
      // Ignore
    }
    await cleanupBrowserProcessAndProfile(this.proc, this.userDataDir);
  }
}

async function cleanupBrowserProcessAndProfile(
  proc: ManagedProcess,
  userDataDir: string,
): Promise<void> {
  // Kill the entire browser process tree while the parent PID is still alive so
  // child utility/cache processes cannot be reparented and keep profile locks.
  killProcessTreeSync(proc.pid);
  await Promise.race([proc.exited, sleep(1500)]);

  // Short initial cleanup (~300ms); if files remain locked (e.g., reparented child),
  // immediately escalate to command-line process-tree kill before full retries.
  removeDirWithRetries(userDataDir, { maxAttempts: 3, baseDelayMs: 100 });
  if (fs.existsSync(userDataDir)) {
    killProcessesByCommandLineFragmentSync(userDataDir);
    await sleep(150);
    removeDirWithRetries(userDataDir);
  }
  if (fs.existsSync(userDataDir)) {
    killProcessesByCommandLineFragmentSync(userDataDir);
    await sleep(250);
    removeDirWithRetries(userDataDir, { maxAttempts: 6, baseDelayMs: 200 });
  }
}

export async function auditPage(options: {
  url: string;
  viewport?: ViewportSpec;
  beforeNavigate?: (session: CdpPageSession) => Promise<void>;
  waitForText?: string;
  waitForSelector?: string;
  interact?: (session: CdpPageSession) => Promise<void>;
  scrollForLazyMedia?: boolean;
  captureScreenshot?: boolean;
}): Promise<PageAuditResult> {
  const viewport = options.viewport ?? DESKTOP_VIEWPORT;
  const session = await CdpPageSession.launch(viewport);
  try {
    if (options.beforeNavigate) {
      await options.beforeNavigate(session);
    }
    await session.goto(options.url);
    if (options.waitForSelector) {
      await session.waitForSelector(options.waitForSelector);
    }
    if (options.waitForText) {
      await session.waitForText(options.waitForText);
    }
    if (options.interact) {
      await options.interact(session);
    }
    if (options.scrollForLazyMedia !== false) {
      await session.scrollFullPage();
    }
    const layout = await session.inspectLayoutAndMedia(viewport.width);
    const finalUrl = await session.evaluate<string>(`location.href`);
    const bodyText = await session.evaluate<string>(
      `document.body ? document.body.innerText : ""`,
    );
    const screenshotBase64 = options.captureScreenshot
      ? await session.captureScreenshotBase64()
      : undefined;

    return {
      url: options.url,
      finalUrl,
      viewport,
      exceptions: [...session.exceptions],
      consoleErrors: [...session.consoleErrors],
      logErrors: [...session.logErrors],
      brokenImages: layout.brokenImages,
      imageCount: layout.imageCount,
      scrollWidth: layout.scrollWidth,
      innerWidth: layout.innerWidth,
      overflow: layout.overflow,
      bodyText,
      screenshotBase64,
    };
  } finally {
    await session.close();
  }
}

async function waitForDevToolsPort(
  proc: ManagedProcess,
  userDataDir: string,
  timeoutMs: number,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  const portFile = path.join(userDataDir, "DevToolsActivePort");

  while (Date.now() < deadline) {
    const stderrJoined = proc.stderr.join("");
    const match = stderrJoined.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
    if (match) {
      return Number(match[1]);
    }
    if (fs.existsSync(portFile)) {
      try {
        const content = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/)[0];
        const parsed = Number(content);
        if (Number.isInteger(parsed) && parsed > 0) {
          return parsed;
        }
      } catch {
        // File may still be locked by Chromium on Windows; retry on next tick
      }
    }
    await sleep(100);
  }

  throw new Error(
    `Timed out waiting for Chromium DevTools port. stderr: ${proc.stderr.join("")}`,
  );
}

async function waitForPageWsUrl(debugPort: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const targets = (await res.json()) as Array<{
          type?: string;
          webSocketDebuggerUrl?: string;
        }>;
        const page = targets.find(
          (t) => t.type === "page" && typeof t.webSocketDebuggerUrl === "string",
        );
        if (page?.webSocketDebuggerUrl) {
          return page.webSocketDebuggerUrl;
        }
      }
    } catch {
      // Retry
    }
    await sleep(100);
  }
  throw new Error(`No CDP page target found on port ${debugPort}`);
}

async function connectWebSocket(wsUrl: string, timeoutMs: number): Promise<WebSocket> {
  return await new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error(`Timed out connecting to CDP WebSocket ${wsUrl}`));
    }, timeoutMs);

    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.addEventListener("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`CDP WebSocket error: ${String(err)}`));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
