import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "dist", "tillpass.js");
const feedbackCli = path.join(root, "dist", "send-claude-feedback.js");
const reviewCli = path.join(root, "dist", "review-existing-thread.js");
const packageJson = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8"),
) as { version: string };

function run(entry: string, args: string[]) {
  return spawnSync(process.execPath, [entry, ...args], {
    encoding: "utf8",
    cwd: root,
  });
}

describe("tillpass CLI", () => {
  beforeAll(() => {
    const build = spawnSync("npm", ["run", "build"], {
      encoding: "utf8",
      cwd: root,
      shell: process.platform === "win32",
    });
    expect(build.status).toBe(0);
  });

  it("prints usage for --help", () => {
    const result = run(cli, ["--help"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Usage:/);
    expect(result.stdout).toMatch(/--allow-shell/);
    expect(result.stdout).toMatch(/tillpass/);
  });

  it("prints the package version for --version", () => {
    const result = run(cli, ["--version"]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(packageJson.version);
  });

  it("requires --cwd", () => {
    const result = run(cli, ["--task", "noop"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/--cwd is required/);
  });

  it("requires a task", () => {
    const result = run(cli, ["--cwd", root]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/--task or --task-file is required/);
  });

  it("rejects a non-git cwd before calling agents", () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "tillpass-smoke-"));
    try {
      const result = run(cli, ["--cwd", tempDir, "--task", "noop"]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/tillpass:/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("helper CLIs", () => {
  it("print help", () => {
    for (const entry of [feedbackCli, reviewCli]) {
      const result = run(entry, ["--help"]);
      expect(result.status, entry).toBe(0);
      expect(result.stdout).toMatch(/Usage:/);
    }
  });

  it("send-claude-feedback rejects missing required flags", () => {
    const result = run(feedbackCli, []);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/--session is required/);
  });
});

describe("release hygiene", () => {
  it("source tree has no hardcoded personal home paths", () => {
    const sources = [
      path.join(root, "src", "tillpass.ts"),
      path.join(root, "src", "send-claude-feedback.ts"),
      path.join(root, "src", "review-existing-thread.ts"),
    ];
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/\/Users\/[^/\s]+/);
      expect(text).not.toMatch(/\/home\/[^/\s]+/);
    }
  });

  it("npm pack includes LICENSE and omits src", () => {
    const result = spawnSync("npm", ["pack", "--dry-run", "--json"], {
      encoding: "utf8",
      cwd: root,
      shell: process.platform === "win32",
    });
    expect(result.status, result.stderr).toBe(0);
    const packed = JSON.parse(result.stdout) as Array<{
      files: Array<{ path: string }>;
    }>;
    const files = packed[0]?.files.map((entry) => entry.path) ?? [];
    expect(files).toContain("LICENSE");
    expect(files).toContain("dist/tillpass.js");
    expect(files.some((file) => file.startsWith("src/"))).toBe(false);
  });
});
