import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { checkPolicy, createCheckRunner, ENV_KEEP, parentFolders, runInSandbox, sandboxPolicy, startSandbox, toolchainDirs, type SandboxPaths } from "../../../src/features/checks/sandbox.ts";

// The real sandbox, on whatever OS this runs. Skipped (and said so) where it can't start, e.g. Windows
// before its one-time install: the server refuses to start there too.
const sbxError = await startSandbox([]).then(() => "", (e: Error) => e.message);
if (sbxError && process.env.REQUIRE_SANDBOX) throw new Error(sbxError); // CI: a skip would look like a pass
const sbx = { skip: sbxError ? `no sandbox here: ${sbxError}` : false }; // node:test skips on "" too
const darwin = process.platform === "darwin";
// Denied quickly by the sandbox, not by a timeout. macOS says EPERM; Linux has no network namespace at all.
const DENIED = darwin ? /EPERM/ : /EPERM|EACCES|ENETUNREACH|ENOENT|EAI_AGAIN/;

after(() => SandboxManager.reset()); // its proxies would keep the test process alive

const win = process.platform === "win32";

// On Windows checks run as another account, so a folder is private by its permissions, like your real profile.
// A temp folder isn't, so the tests make it so: only you, nothing inherited.
function privateDir(prefix: string): string {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  if (win) execFileSync("icacls", [dir, "/inheritance:r", "/grant:r", `${os.userInfo().username}:(OI)(CI)F`], { stdio: "ignore" });
  return dir;
}

// Checks run in bash or in cmd.exe (Windows), so each probe is a small Node script, written into the folder
// the check runs in and started as `node pN.cjs`: the same in both shells.
let probes = 0;
function js(dir: string, code: string): string {
  const file = `p${++probes}.cjs`;
  fs.writeFileSync(path.join(dir, file), code);
  return `node ${file}`;
}
const READ = (f: string) => `try { process.stdout.write(require("fs").readFileSync(${JSON.stringify(f)}, "utf8")) } catch (e) { console.log(e.message); process.exit(1) }`;
const LIST = (d: string) => `try { console.log(require("fs").readdirSync(${JSON.stringify(d)}).join("\n")) } catch (e) { console.log(e.message); process.exit(1) }`;
const WRITE = (...files: string[]) => `try { for (const f of ${JSON.stringify(files)}) require("fs").writeFileSync(f, "x") } catch (e) { console.log(e.message); process.exit(1) }`;
const CONNECT = (target: string) => `require("net").connect(${target}).on("data", d => { console.log(String(d)); process.exit(0) }).on("error", e => { console.log(e.code); process.exit(1) })`;

const keptEnv = Object.fromEntries(ENV_KEEP.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]!]])));

// A fake home with the folders a check may use, plus a secret it must not read.
function fixture() {
  const home = privateDir("lab-sbx-");
  const dirs = { worktree: "worktrees/wt", checkHome: "check-home", gitDir: "repo/.git", tool: ".toolchain", tmp: "tmp" };
  for (const d of Object.values(dirs)) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.writeFileSync(path.join(home, "secret.txt"), "s3cret");
  fs.writeFileSync(path.join(home, dirs.tool, "tool.txt"), "tool");
  fs.writeFileSync(path.join(home, dirs.worktree, "code.txt"), "code");
  const p: SandboxPaths & { home: string } = {
    home,
    denied: [home],
    worktree: path.join(home, dirs.worktree),
    checkHome: path.join(home, dirs.checkHome),
    gitDir: path.join(home, dirs.gitDir),
    readable: [path.join(home, dirs.tool)],
    tmp: [path.join(home, dirs.tmp)],
  };
  const run = (command: string, o: { timeoutMs?: number; signal?: AbortSignal; domains?: string[] } = {}) =>
    runInSandbox(p, o.domains ?? [], command, { ...keptEnv, HOME: p.checkHome }, o.timeoutMs ?? 20_000, o.signal ?? new AbortController().signal);
  return { p, run, probe: (code: string) => js(p.worktree, code) };
}

test("each OS gets the policy it can enforce: per command, or (Windows) granted at start", () => {
  const p: SandboxPaths = { denied: ["/h"], worktree: "/h/w/t1", checkHome: "/h/ch", gitDir: "/r/.git", readable: ["/h/.sdkman"], tmp: ["/tmp"] };
  for (const os of ["darwin", "linux"] as const) {
    const { session, command } = checkPolicy(os, p);
    assert.equal(session, undefined);
    assert.deepEqual(command, sandboxPolicy(p));
  }
  const { session, command } = checkPolicy("win32", p);
  assert.deepEqual(command, {}, "no allowRead/allowWrite per command: the runtime throws on Windows");
  assert.deepEqual(session, { denyRead: [], allowRead: ["/h/w/t1", "/h/ch", "/r/.git", "/h/.sdkman"], allowWrite: ["/h/w/t1", "/h/ch"], denyWrite: ["/r/.git"] });
});

test("parentFolders: every folder above the grants, once, drive root left out", () => {
  const w = path.win32;
  assert.deepEqual(parentFolders(["C:\\Users\\me\\.lab\\worktrees\\t-1", "C:\\Users\\me\\.lab\\check-home"], w), ["C:\\Users\\me\\.lab\\worktrees", "C:\\Users\\me\\.lab", "C:\\Users\\me", "C:\\Users"]);
  assert.deepEqual(parentFolders(["/a/b"]), ["/a"]);
});

test("a check runs in the worktree and reports exit code and output", sbx, async () => {
  const { p, run, probe } = fixture();
  const ok = await run(probe(`console.log(process.cwd()); console.log("out"); console.error("err")`));
  assert.equal(ok.exitCode, 0);
  assert.ok(ok.output.includes(`${p.worktree}\n`), ok.output);
  assert.match(ok.output, /out/);
  assert.match(ok.output, /err/);
  assert.equal((await run("exit 3")).exitCode, 3);
  if (win) assert.match((await run("echo %OS%")).output, /Windows_NT/, "checks run in cmd.exe, as the planner is told");
});

test("reads: worktree and toolchains yes, the rest of home no", sbx, async () => {
  const { p, run, probe } = fixture();
  assert.equal((await run(probe(READ("code.txt")))).output, "code");
  assert.equal((await run(probe(READ(path.join(p.readable[0], "tool.txt"))))).output, "tool");
  const secret = await run(probe(READ(path.join(p.home, "secret.txt"))));
  assert.notEqual(secret.exitCode, 0);
  assert.doesNotMatch(secret.output, /s3cret/);
  if (darwin) assert.match(secret.output, /operation not permitted/i);
  // Listing is a read too. macOS refuses it; Linux mounts an empty folder over it. Either way nothing shows.
  const ls = await run(probe(LIST(p.home)));
  assert.doesNotMatch(ls.output, /secret\.txt/, "listing home is a read too");
  if (darwin) assert.notEqual(ls.exitCode, 0);
});

test("writes: worktree and check home yes, elsewhere no", sbx, async () => {
  const { p, run, probe } = fixture();
  assert.equal((await run(probe(WRITE("new.txt", path.join(p.checkHome, "cache.txt"))))).exitCode, 0);
  // A path in your real home: outside every writable folder. Removed afterwards in case the sandbox failed.
  const outside = path.join(os.homedir(), `.lab-sandbox-test-${process.pid}`);
  try {
    const r = await run(probe(WRITE(outside)));
    assert.notEqual(r.exitCode, 0);
    assert.ok(!fs.existsSync(outside));
  } finally {
    fs.rmSync(outside, { force: true });
  }
  assert.notEqual((await run(probe(WRITE(path.join(p.gitDir, "config"))))).exitCode, 0, "the repo's .git is read-only: no planting hooks");
});

test("network: loopback for the check's own processes yes, outside no", sbx, async () => {
  const { run, probe } = fixture();
  // What Gradle does: a server and a client inside the same check, on loopback.
  const self = await run(probe(`const n = require("net"); const s = n.createServer(c => c.end("pong")).listen(0, "127.0.0.1", () => n.connect(s.address().port, "127.0.0.1").on("data", d => { console.log(String(d)); process.exit(0) }))`));
  assert.match(self.output, /pong/);
  // Raw IPs skip DNS and the proxy: the escape that a too-broad loopback rule let through (step 03, trap 1).
  const out = await run(probe(CONNECT(`80, "1.1.1.1"`)), { timeoutMs: 10_000 });
  assert.equal(out.timedOut, false);
  assert.match(out.output, DENIED, "TCP denied by the sandbox, not a timeout");
  // A real DNS query: macOS and Linux refuse the send; Windows drops it silently, so wait for an answer.
  const query = `Buffer.concat([Buffer.from("123401000001000000000000", "hex"), Buffer.from("\\x07example\\x03com\\x00\\x00\\x01\\x00\\x01", "latin1")])`;
  const udp = await run(probe(`const s = require("dgram").createSocket("udp4"); s.on("message", () => { console.log("ANSWERED"); process.exit(0) });
s.send(${query}, 53, "1.1.1.1", e => { if (e) { console.log(e.code); process.exit(1) } setTimeout(() => { console.log("NO ANSWER"); process.exit(1) }, 3000) })`), { timeoutMs: 10_000 });
  assert.doesNotMatch(udp.output, /ANSWERED/, "UDP too (DNS, for instance)");
  if (!win) assert.match(udp.output, DENIED);
  // An allowlist opens those domains through the proxy, not raw IPs around it.
  const allowed = await run(probe(CONNECT(`80, "1.1.1.1"`)), { timeoutMs: 10_000, domains: ["example.com"] });
  assert.equal(allowed.timedOut, false);
  assert.match(allowed.output, DENIED, "raw IP still denied with an allowlist");
});

test("no Unix sockets in home (Docker's lives there), even with network on", { skip: sbx.skip || (win && "Docker on Windows uses a named pipe, not a socket in your home") }, async () => {
  for (const network of [false, true]) {
    const { p, run, probe } = fixture();
    const sock = path.join(p.home, "docker.sock");
    const server = net.createServer((s) => s.end("pong")).listen(sock);
    await new Promise((r) => server.once("listening", r));
    try {
      const r = await run(probe(CONNECT(JSON.stringify(sock))), { domains: network ? ["example.com"] : [] });
      assert.match(r.output, DENIED, `network ${network}`);
    } finally {
      server.close();
    }
  }
});

test("a check that runs too long is killed, with what it started", sbx, async () => {
  const { run, probe } = fixture();
  const r = await run(probe(`require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "inherit" }); setTimeout(() => {}, 30000)`), { timeoutMs: 300 });
  assert.equal(r.timedOut, true);
  assert.ok(r.durationMs < 5_000, `took ${r.durationMs} ms`);
});

test("cancelling the ticket kills the check", sbx, async () => {
  const { run, probe } = fixture();
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 200);
  const r = await run(probe("setTimeout(() => {}, 30000)"), { signal: abort.signal });
  assert.notEqual(r.exitCode, 0);
  assert.equal(r.timedOut, false);
});

test("checks get a private HOME and none of your other env vars", sbx, async () => {
  const dataDir = privateDir("lab-data-");
  const worktree = path.join(dataDir, "worktrees", "t-1");
  fs.mkdirSync(worktree, { recursive: true });
  process.env.LAB_TEST_SECRET = "s3cret";
  try {
    const runCheck = await createCheckRunner({ dataDir, allowedDomains: [], timeoutMs: 20_000 });
    const r = await runCheck(js(worktree, `console.log([process.env.HOME, process.env.LAB_TEST_SECRET ?? "unset", process.env.CI].join("|"))`), worktree, worktree, new AbortController().signal);
    const [home, secret, ci] = r.output.trim().split("|");
    assert.deepEqual([secret, ci], ["unset", "true"]);
    // Windows gives the check the sandbox account's own HOME and profile folders; elsewhere it's our check home.
    if (win) assert.notEqual(home, os.homedir());
    else assert.equal(home, path.join(dataDir, "check-home"));
  } finally {
    delete process.env.LAB_TEST_SECRET;
  }
});

test("the lab's data folder stays unreadable even outside home: lab.db, other tickets' worktrees", sbx, async () => {
  const dataDir = privateDir("lab-data-");
  const repo = path.join(dataDir, "repo");
  for (const d of ["worktrees/t-1", "worktrees/t-2", "repo/.git"]) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "lab.db"), "tickets");
  fs.writeFileSync(path.join(dataDir, "worktrees/t-2/other.txt"), "other ticket");
  fs.writeFileSync(path.join(dataDir, "worktrees/t-1/mine.txt"), "mine");
  const mine = path.join(dataDir, "worktrees/t-1");
  const runCheck = await createCheckRunner({ dataDir, allowedDomains: [], timeoutMs: 20_000 });
  const run = (code: string) => runCheck(js(mine, code), mine, repo, new AbortController().signal);
  assert.equal((await run(READ("mine.txt"))).output, "mine");
  const db = await run(READ("../../lab.db"));
  assert.notEqual(db.exitCode, 0);
  assert.doesNotMatch(db.output, /tickets/);
  assert.doesNotMatch((await run(READ("../t-2/other.txt"))).output, /other ticket/);
});

test("toolchainDirs: the top folder in home of each PATH entry, never home itself", () => {
  const home = path.resolve("/Users/me"); // D:\Users\me on Windows
  const java = path.join(home, ".sdkman/candidates/java/current");
  const PATH = [path.join(java, "bin"), path.resolve("/opt/homebrew/bin"), home, "relative/bin", path.join(home, ".nvm/versions/node/v26/bin")].join(path.delimiter);
  assert.deepEqual(toolchainDirs({ PATH, JAVA_HOME: java }, home).sort(), [path.join(home, ".nvm"), path.join(home, ".sdkman")]);
});

test("Ctrl+C and kill still stop a process that started the sandbox", { skip: sbx.skip || (process.platform === "win32" && "no POSIX signals on Windows") }, async () => {
  // The runtime's own signal handler cleans up but doesn't exit; the server would keep running.
  const checks = pathToFileURL(path.resolve(import.meta.dirname, "../../../src/features/checks/sandbox.ts")).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import { startSandbox } from ${JSON.stringify(checks)};
await startSandbox([]); console.log("ready"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (d) => String(d).includes("ready") && resolve());
      child.once("exit", (code) => reject(new Error(`exited early: ${code}`)));
    });
    const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
    child.kill("SIGTERM");
    const code = await Promise.race([exited, new Promise<string>((r) => setTimeout(() => r("still running after 10 s"), 10_000))]);
    assert.equal(code, 143);
  } finally {
    child.kill("SIGKILL");
  }
});
