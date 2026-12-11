import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { createCheckRunner, runSandboxed, sandboxPolicy, startSandbox, toolchainDirs, type SandboxPaths } from "../src/checks.ts";

// The real sandbox, on whatever OS this runs. Skipped (and said so) where it can't start, e.g. Windows
// before its one-time install: the server refuses to start there too.
const sbxError = await startSandbox([]).then(() => "", (e: Error) => e.message);
if (sbxError && process.env.REQUIRE_SANDBOX) throw new Error(sbxError); // CI: a skip would look like a pass
const sbx = { skip: sbxError ? `no sandbox here: ${sbxError}` : false }; // node:test skips on "" too
const darwin = process.platform === "darwin";
// Denied quickly by the sandbox, not by a timeout. macOS says EPERM; Linux has no network namespace at all.
const DENIED = darwin ? /EPERM/ : /EPERM|EACCES|ENETUNREACH|ENOENT|EAI_AGAIN/;

after(() => SandboxManager.reset()); // its proxies would keep the test process alive

// A fake home with the folders a check may use, plus a secret it must not read.
function fixture() {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-sbx-")));
  const dirs = { worktree: "wt", checkHome: "check-home", gitDir: "repo/.git", tool: ".toolchain", tmp: "tmp" };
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
  const run = (command: string, timeoutMs = 20_000, signal = new AbortController().signal) =>
    runSandboxed(sandboxPolicy(p), command, p.worktree, { PATH: process.env.PATH!, HOME: p.checkHome }, timeoutMs, signal);
  return { p, run };
}

test("a check runs in the worktree and reports exit code and output", sbx, async () => {
  const { p, run } = fixture();
  const ok = await run("pwd; echo out; echo err >&2");
  assert.equal(ok.exitCode, 0);
  assert.match(ok.output, new RegExp(`${p.worktree}\\n`));
  assert.match(ok.output, /out/);
  assert.match(ok.output, /err/);
  assert.equal((await run("exit 3")).exitCode, 3);
});

test("reads: worktree and toolchains yes, the rest of home no", sbx, async () => {
  const { p, run } = fixture();
  assert.equal((await run("cat code.txt")).output, "code");
  assert.equal((await run(`cat ${p.readable[0]}/tool.txt`)).output, "tool");
  const secret = await run(`cat ${p.home}/secret.txt`);
  assert.notEqual(secret.exitCode, 0);
  assert.doesNotMatch(secret.output, /s3cret/);
  if (darwin) assert.match(secret.output, /Operation not permitted/);
  // Listing is a read too. macOS refuses it; Linux mounts an empty folder over it. Either way nothing shows.
  const ls = await run(`ls ${p.home}`);
  assert.doesNotMatch(ls.output, /secret\.txt/, "listing home is a read too");
  if (darwin) assert.notEqual(ls.exitCode, 0);
});

test("writes: worktree and check home yes, elsewhere no", sbx, async () => {
  const { p, run } = fixture();
  assert.equal((await run(`echo x > new.txt && echo y > ${p.checkHome}/cache.txt`)).exitCode, 0);
  // A path in your real home: outside every writable folder. Removed afterwards in case the sandbox failed.
  const outside = path.join(os.homedir(), `.lab-sandbox-test-${process.pid}`);
  try {
    const r = await run(`echo x > ${outside}`);
    assert.notEqual(r.exitCode, 0);
    assert.ok(!fs.existsSync(outside));
  } finally {
    fs.rmSync(outside, { force: true });
  }
  assert.notEqual((await run(`echo x > ${p.gitDir}/config`)).exitCode, 0, "the repo's .git is read-only: no planting hooks");
});

test("network: loopback for the check's own processes yes, outside no", sbx, async () => {
  const connect = (host: string, p: number) =>
    `node -e 'require("net").connect(${p}, "${host}").on("data", d => { console.log(String(d)); process.exit(0) }).on("error", e => { console.log(e.code); process.exit(1) })'`;
  const { run } = fixture();
  // What Gradle does: a server and a client inside the same check, on loopback.
  const self = await run(`node -e 'const n = require("net"); const s = n.createServer(c => c.end("pong")).listen(0, "127.0.0.1", () => n.connect(s.address().port, "127.0.0.1").on("data", d => { console.log(String(d)); process.exit(0) }))'`);
  assert.match(self.output, /pong/);
  // Raw IPs skip DNS and the proxy: the escape that a too-broad loopback rule let through (step 03, trap 1).
  const out = await run(connect("1.1.1.1", 80), 10_000);
  assert.equal(out.timedOut, false);
  assert.match(out.output, DENIED, "TCP denied by the sandbox, not a timeout");
  const udp = await run(`node -e 'require("dgram").createSocket("udp4").send("x", 53, "1.1.1.1", e => { console.log(e ? e.code : "SENT"); process.exit(0) })'`, 10_000);
  assert.match(udp.output, DENIED, "UDP too (DNS, for instance)");
  // An allowlist opens those domains through the proxy, not raw IPs around it.
  await startSandbox(["example.com"]);
  try {
    const allowed = await run(connect("1.1.1.1", 80), 10_000);
    assert.equal(allowed.timedOut, false);
    assert.match(allowed.output, DENIED, "raw IP still denied with an allowlist");
  } finally {
    await startSandbox([]);
  }
});

test("no Unix sockets in home (Docker's lives there), even with network on", sbx, async () => {
  for (const network of [false, true]) {
    await startSandbox(network ? ["example.com"] : []);
    const { p, run } = fixture();
    const sock = path.join(p.home, "docker.sock");
    const server = net.createServer((s) => s.end("pong")).listen(sock);
    await new Promise((r) => server.once("listening", r));
    try {
      const r = await run(`node -e 'require("net").connect("${sock}").on("data", d => { console.log(String(d)); process.exit(0) }).on("error", e => { console.log(e.code); process.exit(1) })'`);
      assert.match(r.output, DENIED, `network ${network}`);
    } finally {
      server.close();
    }
  }
  await startSandbox([]);
});

test("a check that runs too long is killed, with what it started", sbx, async () => {
  const { run } = fixture();
  const started = Date.now();
  const r = await run("sleep 30 & sleep 30", 300);
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - started < 5_000);
});

test("cancelling the ticket kills the check", sbx, async () => {
  const { run } = fixture();
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 200);
  const r = await run("sleep 30", 20_000, abort.signal);
  assert.notEqual(r.exitCode, 0);
  assert.equal(r.timedOut, false);
});

test("checks get a private HOME and none of your other env vars", sbx, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-data-"));
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), "lab-wt-"));
  process.env.LAB_TEST_SECRET = "s3cret";
  try {
    const runCheck = await createCheckRunner({ dataDir, repo: worktree, allowedDomains: [], timeoutMs: 20_000 });
    const r = await runCheck('echo "$HOME|${LAB_TEST_SECRET:-unset}|$CI"', fs.realpathSync.native(worktree), new AbortController().signal);
    assert.equal(r.output.trim(), `${path.join(fs.realpathSync.native(dataDir), "check-home")}|unset|true`);
  } finally {
    delete process.env.LAB_TEST_SECRET;
  }
});

test("the lab's data folder stays unreadable even outside home: lab.db, other tickets' worktrees", sbx, async () => {
  const dataDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-data-")));
  const repo = path.join(dataDir, "repo");
  for (const d of ["worktrees/t-1", "worktrees/t-2", "repo/.git"]) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "lab.db"), "tickets");
  fs.writeFileSync(path.join(dataDir, "worktrees/t-2/other.txt"), "other ticket");
  fs.writeFileSync(path.join(dataDir, "worktrees/t-1/mine.txt"), "mine");
  const runCheck = await createCheckRunner({ dataDir, repo, allowedDomains: [], timeoutMs: 20_000 });
  const run = (cmd: string) => runCheck(cmd, path.join(dataDir, "worktrees/t-1"), new AbortController().signal);
  assert.equal((await run("cat mine.txt")).output, "mine");
  const db = await run("cat ../../lab.db");
  assert.notEqual(db.exitCode, 0);
  assert.doesNotMatch(db.output, /tickets/);
  assert.doesNotMatch((await run("cat ../t-2/other.txt")).output, /other ticket/);
});

test("toolchainDirs: the top folder in home of each PATH entry, never home itself", () => {
  const home = path.resolve("/Users/me"); // D:\Users\me on Windows
  const java = path.join(home, ".sdkman/candidates/java/current");
  const PATH = [path.join(java, "bin"), path.resolve("/opt/homebrew/bin"), home, "relative/bin", path.join(home, ".nvm/versions/node/v26/bin")].join(path.delimiter);
  assert.deepEqual(toolchainDirs({ PATH, JAVA_HOME: java }, home).sort(), [path.join(home, ".nvm"), path.join(home, ".sdkman")]);
});

test("Ctrl+C and kill still stop a process that started the sandbox", { skip: sbx.skip || (process.platform === "win32" && "no POSIX signals on Windows") }, async () => {
  // The runtime's own signal handler cleans up but doesn't exit; the server would keep running.
  const checks = pathToFileURL(path.resolve(import.meta.dirname, "../src/checks.ts")).href;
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
