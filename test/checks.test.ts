import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createCheckRunner, runSandboxed, sandboxProfile, toolchainDirs, type SandboxPaths } from "../src/checks.ts";

const mac = { skip: process.platform !== "darwin" && "sandbox-exec is macOS only" };

// A fake home with the folders a check may use, plus a secret it must not read.
function fixture(network = false) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "lab-sbx-")));
  const dirs = { worktree: "wt", checkHome: "check-home", gitDir: "repo/.git", tool: ".toolchain", tmp: "tmp" };
  for (const d of Object.values(dirs)) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.writeFileSync(path.join(home, "secret.txt"), "s3cret");
  fs.writeFileSync(path.join(home, dirs.tool, "tool.txt"), "tool");
  fs.writeFileSync(path.join(home, dirs.worktree, "code.txt"), "code");
  const p: SandboxPaths = {
    home,
    worktree: path.join(home, dirs.worktree),
    checkHome: path.join(home, dirs.checkHome),
    gitDir: path.join(home, dirs.gitDir),
    readable: [path.join(home, dirs.tool)],
    tmp: [path.join(home, dirs.tmp)],
    network,
  };
  const run = (command: string, timeoutMs = 20_000, signal = new AbortController().signal) =>
    runSandboxed(sandboxProfile(p), command, p.worktree, { PATH: process.env.PATH!, HOME: p.checkHome }, timeoutMs, signal);
  return { p, run };
}

test("a check runs in the worktree and reports exit code and output", mac, async () => {
  const { p, run } = fixture();
  const ok = await run("pwd; echo out; echo err >&2");
  assert.equal(ok.exitCode, 0);
  assert.match(ok.output, new RegExp(`${p.worktree}\\n`));
  assert.match(ok.output, /out/);
  assert.match(ok.output, /err/);
  assert.equal((await run("exit 3")).exitCode, 3);
});

test("reads: worktree and toolchains yes, the rest of home no", mac, async () => {
  const { p, run } = fixture();
  assert.equal((await run("cat code.txt")).output, "code");
  assert.equal((await run(`cat ${p.readable[0]}/tool.txt`)).output, "tool");
  const secret = await run(`cat ${p.home}/secret.txt`);
  assert.notEqual(secret.exitCode, 0);
  assert.match(secret.output, /Operation not permitted/);
  assert.notEqual((await run(`ls ${p.home}`)).exitCode, 0, "listing home is a read too");
});

test("writes: worktree and check home yes, elsewhere no", mac, async () => {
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

test("network: loopback yes, outside no (unless allowed)", mac, async () => {
  const server = net.createServer((s) => s.end("pong")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as net.AddressInfo).port;
  const connect = (host: string, p: number) =>
    `node -e 'require("net").connect(${p}, "${host}").on("data", d => { console.log(String(d)); process.exit(0) }).on("error", e => { console.log(e.code); process.exit(1) })'`;
  try {
    const { run } = fixture();
    assert.match((await run(connect("127.0.0.1", port))).output, /pong/);
    const out = await run(connect("1.1.1.1", 80));
    assert.match(out.output, /EPERM/, "TCP denied by the sandbox, not a timeout");
    const udp = await run(`node -e 'require("dgram").createSocket("udp4").send("x", 53, "1.1.1.1", e => { console.log(e ? e.code : "SENT"); process.exit(0) })'`);
    assert.match(udp.output, /EPERM/, "UDP too (DNS, for instance)");
  } finally {
    server.close();
  }
});

test("no Unix sockets in home (Docker's lives there), even with network on", mac, async () => {
  for (const network of [false, true]) {
    const { p, run } = fixture(network);
    const sock = path.join(p.home, "docker.sock");
    const server = net.createServer((s) => s.end("pong")).listen(sock);
    await new Promise((r) => server.once("listening", r));
    try {
      const r = await run(`node -e 'require("net").connect("${sock}").on("data", d => { console.log(String(d)); process.exit(0) }).on("error", e => { console.log(e.code); process.exit(1) })'`);
      assert.match(r.output, /EPERM/, `network ${network}`);
    } finally {
      server.close();
    }
  }
});

test("a check that runs too long is killed, with what it started", mac, async () => {
  const { run } = fixture();
  const started = Date.now();
  const r = await run("sleep 30 & sleep 30", 300);
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - started < 5_000);
});

test("cancelling the ticket kills the check", mac, async () => {
  const { run } = fixture();
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 200);
  const r = await run("sleep 30", 20_000, abort.signal);
  assert.notEqual(r.exitCode, 0);
  assert.equal(r.timedOut, false);
});

test("checks get a private HOME and none of your other env vars", mac, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lab-data-"));
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), "lab-wt-"));
  process.env.LAB_TEST_SECRET = "s3cret";
  try {
    const runCheck = createCheckRunner({ dataDir, repo: worktree, network: false, timeoutMs: 20_000 });
    const r = await runCheck('echo "$HOME|${LAB_TEST_SECRET:-unset}|$CI"', fs.realpathSync.native(worktree), new AbortController().signal);
    assert.equal(r.output.trim(), `${path.join(fs.realpathSync.native(dataDir), "check-home")}|unset|true`);
  } finally {
    delete process.env.LAB_TEST_SECRET;
  }
});

test("toolchainDirs: the top folder in home of each PATH entry, never home itself", () => {
  const home = "/Users/me";
  const env = { PATH: `/Users/me/.sdkman/candidates/java/current/bin:/opt/homebrew/bin:/Users/me:relative/bin:/Users/me/.nvm/versions/node/v26/bin`, JAVA_HOME: "/Users/me/.sdkman/candidates/java/current" };
  assert.deepEqual(toolchainDirs(env, home).sort(), ["/Users/me/.nvm", "/Users/me/.sdkman"]);
});
