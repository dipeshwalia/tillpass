#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";
import { readFileSync } from "node:fs";

type RpcMessage = {
  id?: number | string;
  method?: string;
  result?: Record<string, unknown>;
  error?: { message?: string };
  params?: Record<string, unknown>;
};

function packageVersion(): string {
  try {
    const packageJsonPath = new URL("../package.json", import.meta.url);
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
      version?: string;
    };
    return packageJson.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function usage(): string {
  return `Usage:
  review-existing-thread --thread <id> --cwd <repository> --target <label>

Options:
  --help   Show this help

Resumes an existing Codex thread through \`codex app-server proxy\` and asks for
a read-only review. Requires the \`codex\` CLI on PATH.

This helper does not set sandbox options itself; safety depends on the resumed
thread's prior sandbox settings. Prefer the main \`tillpass\` CLI, which starts
Codex with sandboxMode: read-only.`;
}

function takeValue(args: string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

type Config = {
  threadId: string;
  cwd: string;
  target: string;
};

function parseArgs(args: string[]): Config | null {
  if (args.includes("--help") || args.includes("-h")) {
    return null;
  }

  let threadId = "";
  let cwd = "";
  let target = "";

  for (let i = 0; i < args.length; i += 1) {
    switch (args[i]) {
      case "--thread":
        threadId = takeValue(args, i, "--thread");
        i += 1;
        break;
      case "--cwd":
        cwd = takeValue(args, i, "--cwd");
        i += 1;
        break;
      case "--target":
        target = takeValue(args, i, "--target");
        i += 1;
        break;
      default:
        throw new Error(`Unknown option: ${args[i]}`);
    }
  }

  if (!threadId) {
    throw new Error("--thread is required");
  }
  if (!cwd) {
    throw new Error("--cwd is required");
  }
  if (!target) {
    throw new Error("--target is required");
  }

  return {
    threadId,
    cwd: path.resolve(cwd),
    target,
  };
}

function run(config: Config): void {
  const prompt = `Review ${config.target} in ${config.cwd}.

Act as a read-only, defect-first reviewer. Inspect the commit diff and relevant surrounding code. Do not edit files, commit, amend, reset, or otherwise modify the repository.

Report every actionable correctness, security, data-loss, contract, or regression finding. Include file paths and line numbers. Ignore style preferences and optional cleanup. If there are no actionable findings, respond exactly with APPROVED followed by a brief reason.`;

  const child = spawn("codex", ["app-server", "proxy"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout });

  let finalResponse = "";
  let completed = false;

  function send(message: unknown): void {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function fail(message: string): never {
    console.error(
      `CODEX_REVIEW_FAILED ${JSON.stringify({ threadId: config.threadId, message })}`,
    );
    child.kill();
    process.exit(1);
  }

  lines.on("line", (line) => {
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      return;
    }

    if (message.error) {
      fail(message.error.message ?? "Unknown app-server error");
    }

    if (message.id === 0) {
      send({ method: "initialized", params: {} });
      send({
        method: "thread/resume",
        id: 1,
        params: { threadId: config.threadId, cwd: config.cwd },
      });
      return;
    }

    if (message.id === 1) {
      send({
        method: "turn/start",
        id: 2,
        params: {
          threadId: config.threadId,
          input: [{ type: "text", text: prompt }],
        },
      });
      return;
    }

    if (
      message.method === "item/completed" &&
      message.params?.item &&
      typeof message.params.item === "object"
    ) {
      const item = message.params.item as Record<string, unknown>;
      if (item.type === "agentMessage" && typeof item.text === "string") {
        finalResponse = item.text;
      }
      return;
    }

    if (message.method === "turn/completed") {
      const turn = message.params?.turn as Record<string, unknown> | undefined;
      const status = turn?.status;
      if (status !== "completed") {
        fail(`Codex turn ended with status ${String(status)}`);
      }
      completed = true;
      console.log(
        `CODEX_REVIEW_COMPLETE ${JSON.stringify({
          threadId: config.threadId,
          target: config.target,
          review: finalResponse,
        })}`,
      );
      child.stdin.end();
    }
  });

  child.on("error", (error) => fail(error.message));
  child.on("exit", (code) => {
    if (!completed) {
      fail(`App-server proxy exited with code ${String(code)}`);
    }
  });

  send({
    method: "initialize",
    id: 0,
    params: {
      clientInfo: {
        name: "tillpass",
        title: "tillpass",
        version: packageVersion(),
      },
    },
  });
}

try {
  const config = parseArgs(process.argv.slice(2));
  if (!config) {
    console.log(usage());
  } else {
    run(config);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`review-existing-thread: ${message}`);
  process.exitCode = 1;
}
