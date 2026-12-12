import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SandboxManager, VENDORED_SRT_WIN_EXE, type SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";
import type { Options } from "@anthropic-ai/claude-agent-sdk";

export interface CheckResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
}

/** Runs a ticket's check command in its worktree. Injected into the runner so tests can fake it. */
/** Runs a ticket's check in its worktree. repo: the ticket's repository, whose .git stays read-only. */
export type RunCheck = (command: string, worktree: string, repo: string, signal: AbortSignal) => Promise<CheckResult>;

export interface SandboxPaths {
  denied: string[]; // unreadable: your home, and the lab's data folder wherever it lives
  worktree: string; // read + write
  checkHome: string; // read + write, used as HOME so build tools cache here, not in your real home
  gitDir: string; // read only: the worktree's .git file points here
  readable: string[]; // read only: toolchains that live in your home (~/.sdkman, ~/.nvm...)
  tmp: string[]; // read + write: temp folders
}

const MAX_OUTPUT = 64_000;
// Only these reach the check. Everything else (API keys, tokens in your shell env) stays out.
// SDKMAN_*: where toolchains live (Gradle finds a project's JDK there). The last lines: what Windows programs need.
// LOCALAPPDATA and ProgramData are for the runtime's Windows helper (srt-win), which keeps its write-grant records
// there; it gives the check the sandbox account's own LOCALAPPDATA, so yours never reaches it.
export const ENV_KEEP = [
  "PATH", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "JAVA_HOME", "SDKMAN_DIR", "SDKMAN_CANDIDATES_DIR",
  "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
  "LOCALAPPDATA", "ProgramData",
];

/**
 * What a check may touch, as a per-command policy for Anthropic's sandbox runtime, which enforces it with
 * each OS's own mechanism: Seatbelt on macOS, bubblewrap on Linux, a dedicated account on Windows.
 * Reads: everything except your home and the lab's data, minus the holes below. Writes: only the holes.
 */
export function sandboxPolicy(p: SandboxPaths): Partial<SandboxRuntimeConfig> {
  // Temp is readable anyway; re-allow it only where it sits in a denied folder (Windows keeps it in your profile).
  // Re-allowing it everywhere backfires: a denied folder inside an allowed one stays denied whole, worktree included.
  const tmpInDenied = p.tmp.filter((t) => p.denied.some((d) => isWithin(t, d)));
  return {
    filesystem: {
      denyRead: p.denied,
      allowRead: [p.worktree, p.checkHome, p.gitDir, ...p.readable, ...tmpInDenied],
      allowWrite: [p.worktree, p.checkHome, ...p.tmp],
      denyWrite: [p.gitDir], // even if the repo sits in a temp folder: whoever writes .git chooses what git runs
    },
  };
}

type Filesystem = NonNullable<SandboxRuntimeConfig["filesystem"]>;

/**
 * The policy for one check, split the way each OS can enforce it. macOS and Linux take the whole policy with
 * each command. On Windows the runtime grants reads and writes only when it starts (they become permissions on
 * disk, for one shared sandbox account), so there the grants are the start-up config and the command adds none.
 * Windows doesn't deny your home or the data folder: checks run as that other account, which can't read your
 * profile anyway (installed without the profile grant), and a deny on all of home would be written into every
 * file below it, at every check. Temp isn't granted either: the runtime gives each check a temp folder of its own.
 */
export function checkPolicy(platform: NodeJS.Platform, p: SandboxPaths): { session?: Filesystem; command: Partial<SandboxRuntimeConfig> } {
  if (platform !== "win32") return { command: sandboxPolicy(p) };
  return {
    session: { denyRead: [], allowRead: [p.worktree, p.checkHome, p.gitDir, ...p.readable], allowWrite: [p.worktree, p.checkHome], denyWrite: [p.gitDir] },
    command: {},
  };
}

/**
 * Every folder above the granted paths, drive root left out. On Windows a check runs as another account, and
 * Node (realpath) and others look at each folder on the way to a file: without "read attributes" on those, a
 * check in a private folder can't even start its script. The runtime grants that only with its profile grant.
 */
export function parentFolders(granted: string[], p: Pick<typeof path, "dirname"> = path): string[] {
  const out = new Set<string>();
  for (const g of granted) for (let d = p.dirname(g); p.dirname(d) !== d; d = p.dirname(d)) out.add(d);
  return [...out];
}

const attributesGranted = new Set<string>();
function grantParentAttributes(granted: string[]): void {
  for (const dir of parentFolders(granted)) {
    if (attributesGranted.has(dir)) continue;
    attributesGranted.add(dir);
    // (RA) on this folder only, not inherited: its name and dates, never its listing or contents. Folders we
    // don't own (C:\Users) fail here, and already let every user in.
    try { execFileSync("icacls", [dir, "/grant", "sandbox-runtime-users:(RA)"], { stdio: "ignore" }); } catch {}
  }
}

let started: string | null = null; // the network allowlist (and on Windows the grants) the runtime was started with
let trialPassed = false;
let exitsOnSignal = false;
let windowsQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs one check under p. On Windows one check at a time: each one restarts the sandbox with its own grants,
 * so a check can write only its own worktree. Elsewhere checks run side by side, each with its own policy.
 */
export function runInSandbox(
  p: SandboxPaths,
  allowedDomains: string[],
  command: string,
  env: Record<string, string>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<CheckResult> {
  const { session, command: policy } = checkPolicy(process.platform, p);
  const run = async (): Promise<CheckResult> => {
    if (session) grantParentAttributes([p.worktree, p.checkHome, p.gitDir, ...p.readable]);
    await startSandbox(allowedDomains, session);
    // Cancelled while waiting its turn (Windows) or while the sandbox restarted: don't start it at all.
    if (signal.aborted) return { exitCode: null, output: "Cancelled before the check started.", timedOut: false, durationMs: 0 };
    return runSandboxed(policy, command, p.worktree, env, timeoutMs, signal);
  };
  if (process.platform !== "win32") return run();
  const result = windowsQueue.then(run);
  windowsQueue = result.catch(() => {});
  return result;
}

/**
 * Starts the sandbox runtime once per process (it runs the network proxies). Fails closed: on an OS it
 * doesn't support, or without its dependencies, this throws, and checks never run unsandboxed.
 * allowedDomains: hosts a check may reach (e.g. registry.npmjs.org); empty means no network at all.
 */
export async function startSandbox(allowedDomains: string[], filesystem?: Filesystem): Promise<void> {
  const key = JSON.stringify({ allowedDomains, filesystem });
  if (started === key) return;
  if (!SandboxManager.isSupportedPlatform()) throw new Error(`Checks need a sandbox, and ${process.platform} isn't supported by it.`);
  if (started !== null) await SandboxManager.reset();
  started = null;
  // The dependency check reads the started config (on Windows, to find the helper), so it runs after initialize.
  const init = () => SandboxManager.initialize(
    {
      // Loopback for the check's own processes (Gradle's daemon and file locks). Linux ignores it: the
      // check gets its own network namespace, with a loopback of its own.
      network: { allowedDomains, deniedDomains: [], allowLocalBinding: true },
      filesystem: filesystem ?? { denyRead: [], allowWrite: [], denyWrite: [] },
      windows: { srtWin: { path: VENDORED_SRT_WIN_EXE } }, // the helper shipped in the npm package
    },
    undefined,
    true, // watch macOS's sandbox log, so denials can be named in the output
  ).then(async () => (await SandboxManager.checkDependenciesAsync()).errors, (e: Error) => [e.message]);
  let errors = await init();
  // Windows: the first check after an install can create the sandbox account's profile and pass the runtime's
  // 30s limit (seen on fresh CI machines). Once the profile exists it's quick, so one more try settles it.
  if (process.platform === "win32" && errors.some((e) => /srt-win .* timed out after/.test(e))) {
    await SandboxManager.reset();
    errors = await init();
  }
  if (!errors.length && !trialPassed) {
    // The check above can pass while every command still fails (seen on Ubuntu 26.04: the namespace setup
    // dies). Run one trivial command now, so the server refuses to start instead of failing every ticket.
    // Once per process: on Windows the sandbox restarts for every check.
    const env: Record<string, string> = {};
    for (const k of ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k]!;
    const r = await runSandboxed({}, "exit 0", os.tmpdir(), env, 30_000, new AbortController().signal);
    if (r.exitCode !== 0) errors.push(`a trial command failed (exit ${r.exitCode}): ${r.output.trim().slice(0, 500)}`);
    else trialPassed = true;
  }
  if (errors.length) {
    await SandboxManager.reset();
    throw new Error(`The check sandbox can't start:\n- ${errors.join("\n- ")}\n${INSTALL_HINT}`);
  }
  started = key;
  if (!exitsOnSignal) {
    // The runtime cleans up on SIGINT/SIGTERM, and any handler replaces Node's default exit: Ctrl+C would
    // stop the proxies and leave the server running. So exit once its cleanup is done.
    exitsOnSignal = true;
    for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const)
      process.once(signal, () => void SandboxManager.reset().finally(() => process.exit(code)));
  }
}

const INSTALL_HINT =
  ({
    linux: "On Debian/Ubuntu: sudo apt-get install bubblewrap socat ripgrep (Ubuntu 24.04 also: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0; 26.04 failed in our CI even with it)",
    // Without the profile grant: our policy denies your home anyway, and the grant would make it readable.
    win32: "On Windows, once per machine (one admin prompt): npx @anthropic-ai/sandbox-runtime windows-install --allow-loopback --skip-profile-grant",
  } as Record<string, string>)[process.platform] ?? "";

/**
 * The sandbox the agent's Bash runs in (the SDK's, built on the same runtime as the checks'). A command it allows
 * runs without asking: writes only in the worktree (minus readOnly files), reads the worktree, `readable` (the
 * repo's git data) and your toolchains but nothing else in your home, and reaches only allowedDomains.
 * unsandboxed: a command that needs more may ask to leave it (and then asks you); false: it simply fails.
 */
export function agentSandbox(o: { cwd: string; allowedDomains: string[]; env: NodeJS.ProcessEnv; home: string; readable?: string[]; readOnly?: string[]; unsandboxed: boolean }): Options["sandbox"] {
  return {
    enabled: true,
    failIfUnavailable: true, // no sandbox on this machine: the run fails instead of running commands unsandboxed
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: o.unsandboxed,
    network: { strictAllowlist: true, allowedDomains: o.allowedDomains },
    filesystem: {
      denyRead: [o.home],
      // git stops at a config file it can't read: yours (name, ignores, aliases) is readable, never writable.
      allowRead: [o.cwd, ...(o.readable ?? []), path.join(o.home, ".gitconfig"), path.join(o.home, ".config", "git"), ...toolchainDirs(o.env, o.home)],
      denyWrite: o.readOnly ?? [],
    },
    credentials: { preset: "standard" },
  };
}

/** The top folder in your home of each PATH entry (and JAVA_HOME): ~/.sdkman/candidates/java/current/bin → ~/.sdkman. */
export function toolchainDirs(env: NodeJS.ProcessEnv, home: string): string[] {
  const dirs = new Set<string>();
  for (const entry of [...(env.PATH ?? "").split(path.delimiter), env.JAVA_HOME ?? ""]) {
    if (!path.isAbsolute(entry)) continue;
    for (const p of [entry, realpathOr(entry)]) {
      const rel = path.relative(home, p);
      const top = rel.split(path.sep)[0];
      if (rel && top !== ".." && !path.isAbsolute(rel)) dirs.add(path.join(home, top)); // never all of home
    }
  }
  return [...dirs];
}

export async function createCheckRunner(opts: { dataDir: string; allowedDomains: string[]; timeoutMs: number }): Promise<RunCheck> {
  await startSandbox(opts.allowedDomains);
  const home = realpathOr(os.homedir());
  const dataDir = realpathOr(opts.dataDir);
  const checkHome = path.join(dataDir, "check-home");
  fs.mkdirSync(checkHome, { recursive: true });
  const env: Record<string, string> = {
    HOME: checkHome,
    USERPROFILE: checkHome,
    // Java takes user.home from the system user database, not $HOME. The sandbox owns JAVA_TOOL_OPTIONS (its
    // proxy agent goes there), so this goes in JDK_JAVA_OPTIONS, which the java launcher also reads.
    JDK_JAVA_OPTIONS: `-Duser.home=${checkHome}`,
    GRADLE_USER_HOME: path.join(checkHome, ".gradle"),
    // Node's fetch ignores HTTP(S)_PROXY unless told, and the proxy is the only way out of the sandbox.
    NODE_USE_ENV_PROXY: "1",
    TMPDIR: os.tmpdir(),
    CI: "true",
  };
  for (const k of ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  writeGradleProxyAuth(env.GRADLE_USER_HOME);
  const paths = {
    denied: [home, dataDir], // the data folder holds lab.db, the token hash and other tickets' worktrees
    checkHome,
    readable: toolchainDirs(process.env, home),
    // This process's own temp folder (on macOS not all of /private/var/folders: other apps' caches live there).
    tmp: [...new Set([realpathOr(os.tmpdir()), ...(fs.existsSync("/tmp") ? [realpathOr("/tmp")] : [])])],
  };
  // On Windows the check starts from the sandbox account's own env: only PATH and the proxy settings come
  // across, not this env. So ours go into the command itself (cmd.exe). HOME stays the account's own profile.
  const ours = process.platform === "win32" ? (["CI", "GRADLE_USER_HOME", "JDK_JAVA_OPTIONS"] as const).map((k) => `set "${k}=${env[k]}" && `).join("") : "";
  return (command, worktree, repo, signal) =>
    runInSandbox({ ...paths, worktree, gitDir: path.join(repo, ".git") }, opts.allowedDomains, ours + command, env, opts.timeoutMs, signal);
}

/** Runs one command under the policy. startSandbox must have run. */
export async function runSandboxed(
  policy: Partial<SandboxRuntimeConfig>,
  command: string,
  cwd: string,
  env: Record<string, string>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<CheckResult> {
  const startedAt = Date.now();
  const commandId = randomBytes(16).toString("base64url"); // names this run's denials in the sandbox log
  // The runtime returns its own env too: a copy of this whole process's environment, secrets included.
  // We use ours. The proxy settings it needs are part of the command line it builds.
  const { argv } = await SandboxManager.wrapWithSandboxArgv(command, undefined, policy, signal, cwd, { commandId });
  return new Promise((resolve) => {
    let output = "";
    let timedOut = false;
    // detached: on macOS and Linux the check gets its own process group, so killing it kills what it started.
    const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    const kill = () => {
      if (!child.pid) return;
      if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else
        try {
          process.kill(-child.pid, "SIGKILL");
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
      SandboxManager.cleanupAfterCommand();
      // On failure, name the sandbox's denials, so the fixing agent doesn't take a blocked download for a bug
      // in the code. A passing check's denials are harmless noise (tools probing what they may not read).
      const all = output + extra;
      const shown = exitCode === 0 ? all : SandboxManager.annotateStderrWithSandboxFailures(commandId, all);
      resolve({ exitCode, output: shown.slice(-MAX_OUTPUT), timedOut, durationMs: Date.now() - startedAt });
    };
    child.on("error", (err) => done(null, `\nCould not start the check: ${err.message}`));
    child.on("close", (code) => done(code));
  });
}

/**
 * Gradle's HTTP client takes proxy credentials only from system properties, not from the Authenticator the
 * sandbox's Java agent installs, so dependency downloads would get "407 Proxy Authentication Required".
 * The token is the one every check already gets in HTTPS_PROXY, and it changes on each start: rewritten here.
 */
function writeGradleProxyAuth(gradleHome: string): void {
  const token = SandboxManager.getProxyAuthToken();
  if (!token) return;
  fs.mkdirSync(gradleHome, { recursive: true });
  const props = ["http", "https"].flatMap((p) => [`systemProp.${p}.proxyUser=srt.gradle`, `systemProp.${p}.proxyPassword=${token}`]);
  fs.writeFileSync(path.join(gradleHome, "gradle.properties"), `# Written by the lab at startup: the check sandbox's proxy login.\n${props.join("\n")}\n`);
}

const isWithin = (p: string, root: string) => {
  const rel = path.relative(root, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

function realpathOr(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}
