import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * How to install a JavaScript repo's dependencies from its lockfile, or null (no package.json, no lockfile, or
 * already installed). A worktree never has node_modules (it's gitignored), and a check can't download them.
 * Scripts are off: a dependency's install script would run as you, outside any sandbox.
 */
export function installCommand(dir: string): string[] | null {
  if (!fs.existsSync(path.join(dir, "package.json")) || fs.existsSync(path.join(dir, "node_modules"))) return null;
  const has = (f: string) => fs.existsSync(path.join(dir, f));
  if (has("package-lock.json") || has("npm-shrinkwrap.json")) return ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"];
  if (has("pnpm-lock.yaml")) return ["pnpm", "install", "--frozen-lockfile", "--ignore-scripts"];
  if (has("yarn.lock")) return ["yarn", "install", "--frozen-lockfile", "--ignore-scripts"];
  if (has("bun.lock") || has("bun.lockb")) return ["bun", "install", "--frozen-lockfile", "--ignore-scripts"];
  return null;
}

/** Installs them, with your network; the lockfile is the base commit's, before the agent could change it. */
export function installDeps(dir: string, cmd: string[], timeoutMs = 10 * 60_000): Promise<void> {
  return new Promise((resolve, reject) => {
    // Windows runs it through cmd (npm is npm.cmd there): a missing command is cmd's exit code 9009, not ENOENT.
    execFile(cmd[0], cmd.slice(1), { cwd: dir, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, shell: process.platform === "win32" }, (err, _out, stderr) => {
      if (!err) return resolve();
      const code = (err as NodeJS.ErrnoException).code as unknown;
      const missing = code === "ENOENT" || code === 9009 || /is not recognized as an internal or external command/.test(stderr);
      reject(new Error(`${missing ? `${cmd[0]} isn't installed` : err.message.split("\n")[0]}${stderr ? `\n${stderr.trim().slice(-2000)}` : ""}`));
    });
  });
}
