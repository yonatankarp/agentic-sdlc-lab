import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface CheckResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
}

/** Runs a ticket's check command in its worktree. Injected into the runner so tests can fake it. */
export type RunCheck = (command: string, worktree: string, signal: AbortSignal) => Promise<CheckResult>;

export interface SandboxPaths {
  home: string; // your real home: unreadable except the paths below
  worktree: string; // read + write
  checkHome: string; // read + write, used as HOME so build tools cache here, not in your real home
  gitDir: string; // read only: the worktree's .git file points here
  readable: string[]; // read only: toolchains that live in your home (~/.sdkman, ~/.nvm...)
  tmp: string[]; // read + write: temp folders
  network: boolean; // outside network; loopback is always allowed (Gradle needs it for file locks)
}

const MAX_OUTPUT = 64_000;
// Only these reach the check. Everything else (API keys, tokens in your shell env) stays out.
const ENV_KEEP = ["PATH", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "JAVA_HOME"];

/**
 * A macOS Seatbelt profile (the mechanism behind sandbox-exec, and Claude Code's own sandbox).
 * Default allow, then deny what a check must not do: write outside its folders, read your home,
 * reach the network.
 */
export function sandboxProfile(p: SandboxPaths): string {
  const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const sub = (s: string) => `(subpath ${q(s)})`;
  const writable = [p.worktree, p.checkHome, ...p.tmp].map(sub);
  const readable = [p.worktree, p.checkHome, p.gitDir, ...p.readable, ...p.tmp].map(sub);
  return [
    "(version 1)",
    "(allow default)",
    `(deny file-write* (require-not (require-any ${writable.join(" ")} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))))`,
    // file-read-data, not file-read*: path lookups still need metadata of the folders above the worktree.
    `(deny file-read-data (require-all ${sub(p.home)} (require-not (require-any ${readable.join(" ")}))))`,
    // Even with network on: no Unix sockets in your home or Docker's. A check that can reach the Docker
    // socket (~/.docker/run/docker.sock on Docker Desktop) can start a container outside this sandbox.
    `(deny network-outbound (remote unix-socket ${sub(p.home)}) (remote unix-socket (path-literal "/private/var/run/docker.sock")))`,
    // Loopback only: bind, accept and connect on localhost. Careful: `(allow network* (local ip "localhost:*"))`
    // looks the same but also allows outbound connections to any address (measured; see the step 03 doc).
    ...(p.network
      ? []
      : [
          "(deny network*)",
          '(allow network-bind (local ip "localhost:*"))',
          '(allow network-inbound (local ip "localhost:*"))',
          '(allow network* (remote ip "localhost:*"))',
        ]),
  ].join("\n");
}

/** The top folder in your home of each PATH entry (and JAVA_HOME): ~/.sdkman/candidates/java/current/bin → ~/.sdkman. */
export function toolchainDirs(env: NodeJS.ProcessEnv, home: string): string[] {
  const dirs = new Set<string>();
  for (const entry of [...(env.PATH ?? "").split(":"), env.JAVA_HOME ?? ""]) {
    if (!path.isAbsolute(entry)) continue;
    for (const p of [entry, realpathOr(entry)]) {
      const rel = path.relative(home, p);
      const top = rel.split(path.sep)[0];
      if (rel && top !== ".." && !path.isAbsolute(rel)) dirs.add(path.join(home, top)); // never all of home
    }
  }
  return [...dirs];
}

export function createCheckRunner(opts: { dataDir: string; repo: string; network: boolean; timeoutMs: number }): RunCheck {
  const home = fs.realpathSync.native(os.homedir());
  const checkHome = path.join(fs.realpathSync.native(opts.dataDir), "check-home");
  fs.mkdirSync(checkHome, { recursive: true });
  // Java takes user.home from the system user database, not $HOME, so JVM tools (Gradle, Maven) need it set too.
  const env: Record<string, string> = { HOME: checkHome, JAVA_TOOL_OPTIONS: `-Duser.home=${checkHome}`, TMPDIR: os.tmpdir(), CI: "true" };
  for (const k of ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  const readable = toolchainDirs(process.env, home);
  const gitDir = path.join(opts.repo, ".git");
  // This process's own temp folder, not all of /private/var/folders: that also holds other apps' caches.
  const tmp = ["/private/tmp", fs.realpathSync.native(os.tmpdir())];

  return (command, worktree, signal) => {
    const profile = sandboxProfile({ home, worktree, checkHome, gitDir, readable, tmp, network: opts.network });
    return runSandboxed(profile, command, worktree, env, opts.timeoutMs, signal);
  };
}

export function runSandboxed(
  profile: string,
  command: string,
  cwd: string,
  env: Record<string, string>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<CheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    // detached: the check gets its own process group, so killing it also kills what it started.
    const child = spawn("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", command], {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {} // already gone
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    signal.addEventListener("abort", kill, { once: true });
    const done = (exitCode: number | null, extra = "") => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      resolve({ exitCode, output: output + extra, timedOut, durationMs: Date.now() - started });
    };
    child.on("error", (err) => done(null, `\nCould not start the check: ${err.message}`));
    child.on("close", (code) => done(code));
  });
}

function realpathOr(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}
