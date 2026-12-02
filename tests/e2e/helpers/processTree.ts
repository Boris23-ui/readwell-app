import {
  spawn,
  spawnSync,
  type ChildProcess,
  type SpawnOptions,
} from "node:child_process";
import fs from "node:fs";

const trackedPids = new Set<number>();
let exitHookRegistered = false;

function ensureExitHook(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once("exit", () => {
    for (const pid of Array.from(trackedPids)) {
      killProcessTreeSync(pid);
    }
  });
}

export function trackPid(pid: number | undefined): void {
  if (!pid || pid <= 0) return;
  ensureExitHook();
  trackedPids.add(pid);
}

export function untrackPid(pid: number | undefined): void {
  if (!pid) return;
  trackedPids.delete(pid);
}

export function killProcessTreeSync(pid: number | undefined): void {
  if (!pid || pid <= 0) return;
  trackedPids.delete(pid);

  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      // Process may already have exited
    }
    return;
  }

  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Ignore if already exited
  }
}

export async function killProcessTree(pid: number | undefined): Promise<void> {
  killProcessTreeSync(pid);
}

export interface ManagedProcess {
  child: ChildProcess;
  pid: number;
  stdout: string[];
  stderr: string[];
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  kill: () => Promise<void>;
}

export function spawnNodeScript(
  scriptPath: string,
  args: string[] = [],
  options: {
    cwd?: string;
    env?: Record<string, string | undefined>;
  } = {},
): ManagedProcess {
  return spawnDirect(process.execPath, [scriptPath, ...args], options);
}

export function spawnDirect(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: Record<string, string | undefined>;
  } = {},
): ManagedProcess {
  const spawnOpts: SpawnOptions = {
    cwd: options.cwd,
    env: options.env ? { ...options.env } : { ...process.env },
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  };

  const child = spawn(command, args, spawnOpts);
  const pid = child.pid ?? 0;
  trackPid(pid);

  const stdout: string[] = [];
  const stderr: string[] = [];

  child.stdout?.on("data", (chunk: Buffer | string) => {
    const text = chunk.toString();
    stdout.push(text);
    if (stdout.length > 200) stdout.shift();
  });

  child.stderr?.on("data", (chunk: Buffer | string) => {
    const text = chunk.toString();
    stderr.push(text);
    if (stderr.length > 200) stderr.shift();
  });

  const exited = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.once("exit", (code, signal) => {
      untrackPid(pid);
      resolve({ code, signal });
    });
    child.once("error", () => {
      untrackPid(pid);
      resolve({ code: -1, signal: null });
    });
  });

  return {
    child,
    pid,
    stdout,
    stderr,
    exited,
    kill: async () => {
      killProcessTreeSync(pid);
      await Promise.race([
        exited,
        new Promise<void>((r) => setTimeout(r, 2000)),
      ]);
    },
  };
}

export function runCommandSync(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: Record<string, string | undefined>;
    timeoutMs?: number;
  } = {},
): { status: number; stdout: string; stderr: string } {
  const res = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ? { ...options.env } : { ...process.env },
    shell: false,
    windowsHide: true,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 120_000,
    maxBuffer: 20 * 1024 * 1024,
  });

  return {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: res.stdout || "",
    stderr: res.stderr || (res.error ? String(res.error) : ""),
  };
}

export function killProcessesByCommandLineFragmentSync(fragment: string): void {
  if (!fragment || process.platform !== "win32") return;
  try {
    const res = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$f = $env:RW_KILL_FRAGMENT; if ($f) { Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($f, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { $_.ProcessId } }",
      ],
      {
        env: { ...process.env, RW_KILL_FRAGMENT: fragment },
        stdio: ["ignore", "pipe", "ignore"],
        encoding: "utf8",
        windowsHide: true,
        timeout: 25_000,
      },
    );
    const stdout = res.stdout || "";
    const pids = stdout
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter(
        (pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid,
      );
    for (const pid of new Set(pids)) {
      killProcessTreeSync(pid);
    }
  } catch {
    // Best-effort cleanup
  }
}

function sleepSync(ms: number): void {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function removeDirWithRetries(
  dirPath: string,
  options?: { maxAttempts?: number; baseDelayMs?: number },
): void {
  const maxAttempts = options?.maxAttempts ?? 12;
  const baseDelayMs = options?.baseDelayMs ?? 150;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (!fs.existsSync(dirPath)) return;

    try {
      fs.rmSync(dirPath, {
        recursive: true,
        force: true,
        maxRetries: 2,
        retryDelay: 50,
      });
    } catch {
      // Fall through to OS-level fallback and retry loop
    }

    if (!fs.existsSync(dirPath)) return;

    if (process.platform === "win32") {
      try {
        spawnSync("cmd", ["/c", "rmdir", "/s", "/q", dirPath], {
          stdio: "ignore",
          windowsHide: true,
        });
      } catch {
        // Ignore and retry after backoff
      }
    }

    if (!fs.existsSync(dirPath)) return;

    if (attempt < maxAttempts - 1) {
      sleepSync(Math.min(1000, baseDelayMs * (attempt + 1)));
    }
  }
}
