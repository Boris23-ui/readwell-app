import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { REPO_ROOT, getFreePort } from "./env.js";
import {
  runCommandSync,
  spawnNodeScript,
  type ManagedProcess,
} from "./processTree.js";

export interface RunningServer {
  url: string;
  port: number;
  stop: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".map": "application/json",
};

function cleanBaseEnv(): Record<string, string> {
  const keepKeys = [
    "PATH",
    "Path",
    "PATHEXT",
    "SystemRoot",
    "SYSTEMROOT",
    "ComSpec",
    "COMSPEC",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOME",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "CommonProgramFiles",
  ];
  const env: Record<string, string> = {};
  for (const key of keepKeys) {
    const val = process.env[key];
    if (typeof val === "string") {
      env[key] = val;
    }
  }
  return env;
}

export async function waitForHttpReady(
  url: string,
  options: { timeoutMs?: number; intervalMs?: number; acceptStatus?: (s: number) => boolean } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 45_000;
  const intervalMs = options.intervalMs ?? 200;
  const acceptStatus = options.acceptStatus ?? ((s: number) => s >= 200 && s < 400);
  const deadline = Date.now() + timeoutMs;
  let lastError = "";

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_500) });
      if (acceptStatus(res.status)) {
        return;
      }
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`Timed out waiting for ${url} (${lastError})`);
}

export function buildApiServerOnce(): void {
  const apiDir = path.join(REPO_ROOT, "artifacts", "api-server");
  const buildScript = path.join(apiDir, "build.mjs");
  const res = runCommandSync(process.execPath, [buildScript], {
    cwd: apiDir,
    env: { ...cleanBaseEnv(), NODE_ENV: "production" },
    timeoutMs: 60_000,
  });
  if (res.status !== 0) {
    throw new Error(
      `Failed to build artifacts/api-server (exit ${res.status}):\n${res.stdout}\n${res.stderr}`,
    );
  }
}

function getLatestMtimeMs(targetPath: string): number {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) {
    return stat.mtimeMs;
  }
  let latest = stat.mtimeMs;
  const stack = [targetPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const full = path.join(current, entry.name);
      const entryStat = fs.statSync(full);
      if (entryStat.mtimeMs > latest) {
        latest = entryStat.mtimeMs;
      }
      if (entry.isDirectory()) {
        stack.push(full);
      }
    }
  }
  return latest;
}

export function buildBrowserExtensionIfNeeded(force = false): void {
  const extDir = path.join(REPO_ROOT, "artifacts", "browser-extension");
  const manifestPath = path.join(extDir, "dist", "manifest.json");
  const indexHtmlPath = path.join(extDir, "dist", "index.html");
  if (!force && fs.existsSync(manifestPath) && fs.existsSync(indexHtmlPath)) {
    const distMtimeMs = Math.min(
      fs.statSync(manifestPath).mtimeMs,
      fs.statSync(indexHtmlPath).mtimeMs,
    );
    const watchPaths = [
      path.join(extDir, "src"),
      path.join(extDir, "public"),
      path.join(extDir, "package.json"),
      path.join(extDir, "manifest.json"),
      path.join(extDir, "index.html"),
      path.join(extDir, "vite.config.ts"),
      path.join(extDir, "tsconfig.json"),
      path.join(extDir, "tsconfig.app.json"),
      path.join(extDir, "tsconfig.node.json"),
    ];
    const latestSourceMtimeMs = Math.max(...watchPaths.map((p) => getLatestMtimeMs(p)));
    if (latestSourceMtimeMs <= distMtimeMs) {
      return;
    }
  }
  const cmd = process.platform === "win32" ? "cmd" : "pnpm";
  const args =
    process.platform === "win32"
      ? ["/c", "pnpm --filter browser-extension run build"]
      : ["--filter", "browser-extension", "run", "build"];
  const res = runCommandSync(cmd, args, {
    cwd: REPO_ROOT,
    timeoutMs: 90_000,
  });
  if (res.status !== 0) {
    throw new Error(
      `Failed to build browser-extension (exit ${res.status}):\n${res.stdout}\n${res.stderr}`,
    );
  }
}

export function exportReadwellWebOnce(
  apiUrl: string,
  outputDir: string,
): void {
  const readwellDir = path.join(REPO_ROOT, "artifacts", "readwell");
  const expoCli = path.join(readwellDir, "node_modules", "expo", "bin", "cli");

  if (fs.existsSync(outputDir)) {
    fs.rmSync(outputDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
  fs.mkdirSync(path.dirname(outputDir), { recursive: true });

  const env: Record<string, string> = {
    ...cleanBaseEnv(),
    CI: "1",
    EXPO_NO_TELEMETRY: "1",
    EXPO_PUBLIC_API_URL: apiUrl,
    NODE_PATH: [
      path.join(readwellDir, "node_modules"),
      path.join(REPO_ROOT, "node_modules", ".pnpm", "node_modules"),
    ].join(path.delimiter),
  };

  const res = runCommandSync(
    process.execPath,
    [expoCli, "export", "--platform", "web", "--clear", "--output-dir", outputDir],
    {
      cwd: readwellDir,
      env,
      timeoutMs: 180_000,
    },
  );

  if (res.status !== 0) {
    throw new Error(
      `Failed to export artifacts/readwell web (exit ${res.status}):\n${res.stdout}\n${res.stderr}`,
    );
  }
}

export async function startApiServer(options?: {
  env?: Record<string, string | undefined>;
  port?: number;
}): Promise<RunningServer & { proc: ManagedProcess }> {
  const apiDir = path.join(REPO_ROOT, "artifacts", "api-server");
  const entryScript = path.join(apiDir, "dist", "index.mjs");
  if (!fs.existsSync(entryScript)) {
    buildApiServerOnce();
  }

  const port = options?.port ?? (await getFreePort());
  const url = `http://127.0.0.1:${port}`;

  const childEnv: Record<string, string | undefined> = {
    ...cleanBaseEnv(),
    NODE_ENV: "production",
    PORT: String(port),
  };

  if (options?.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (v === undefined) {
        delete childEnv[k];
      } else {
        childEnv[k] = v;
      }
    }
  }

  const proc = spawnNodeScript(entryScript, [], {
    cwd: apiDir,
    env: childEnv,
  });

  try {
    await waitForHttpReady(`${url}/api/healthz`, { timeoutMs: 25_000 });
  } catch (err) {
    await proc.kill();
    throw new Error(
      `api-server failed to become ready at ${url}: ${
        err instanceof Error ? err.message : String(err)
      }\nstdout: ${proc.stdout.join("")}\nstderr: ${proc.stderr.join("")}`,
    );
  }

  return {
    url,
    port,
    proc,
    stop: () => proc.kill(),
  };
}

export async function startLandingPageServer(options: {
  appUrl: string;
  port?: number;
}): Promise<RunningServer & { proc: ManagedProcess }> {
  const landingDir = path.join(REPO_ROOT, "artifacts", "landing-page");
  const viteBin = path.join(landingDir, "node_modules", "vite", "bin", "vite.js");
  const port = options.port ?? (await getFreePort());
  const url = `http://127.0.0.1:${port}`;

  const env: Record<string, string> = {
    ...cleanBaseEnv(),
    VITE_APP_URL: options.appUrl,
  };

  const proc = spawnNodeScript(
    viteBin,
    ["--port", String(port), "--strictPort", "--host", "127.0.0.1"],
    {
      cwd: landingDir,
      env,
    },
  );

  try {
    await waitForHttpReady(url, { timeoutMs: 30_000 });
  } catch (err) {
    await proc.kill();
    throw new Error(
      `landing-page failed to become ready at ${url}: ${
        err instanceof Error ? err.message : String(err)
      }\nstdout: ${proc.stdout.join("")}\nstderr: ${proc.stderr.join("")}`,
    );
  }

  return {
    url,
    port,
    proc,
    stop: () => proc.kill(),
  };
}

export async function startStaticDirServer(
  rootDir: string,
  options?: { spaFallback?: boolean; port?: number },
): Promise<RunningServer> {
  const spaFallback = options?.spaFallback ?? true;
  const resolvedRoot = path.resolve(rootDir);

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
    const cleanRel = reqPath.replace(/^\/+/, "");
    let candidate = path.resolve(resolvedRoot, cleanRel);

    // Prevent path traversal outside rootDir
    const rel = path.relative(resolvedRoot, candidate);
    if (
      rel === ".." ||
      rel.startsWith(`..${path.sep}`) ||
      path.isAbsolute(rel)
    ) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("Forbidden");
      return;
    }

    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      candidate = path.join(candidate, "index.html");
    }

    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      const ext = path.extname(reqPath);
      if (spaFallback && !ext) {
        candidate = path.join(resolvedRoot, "index.html");
      } else {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("Not found");
        return;
      }
    }

    if (!fs.existsSync(candidate)) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
      return;
    }

    const ext = path.extname(candidate).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const data = fs.readFileSync(candidate);
    res.writeHead(200, {
      "content-type": contentType,
      "content-length": data.length,
      "cache-control": "no-store",
    });
    res.end(data);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options?.port ?? 0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind static SPA server");
  }

  return {
    url: `http://127.0.0.1:${addr.port}`,
    port: addr.port,
    stop: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
