#!/usr/bin/env node

import { query, type SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { readFile } from "node:fs/promises";
import path from "node:path";

function usage(): string {
  return `Usage:
  send-claude-feedback --session <id> --cwd <repository> --review <file> [options]

Options:
  --target <label>   Short label for the change under review (default: the working tree)
  --help             Show this help

Resumes a Claude Agent SDK session and asks it to address review findings.
Claude may edit files (permissionMode: acceptEdits). Shell access is disabled.`;
}

function takeValue(args: string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

type Config = {
  sessionId: string;
  cwd: string;
  reviewPath: string;
  target: string;
};

function parseArgs(args: string[]): Config | null {
  if (args.includes("--help") || args.includes("-h")) {
    return null;
  }

  let sessionId = "";
  let cwd = "";
  let reviewPath = "";
  let target = "the working tree";

  for (let i = 0; i < args.length; i += 1) {
    switch (args[i]) {
      case "--session":
        sessionId = takeValue(args, i, "--session");
        i += 1;
        break;
      case "--cwd":
        cwd = takeValue(args, i, "--cwd");
        i += 1;
        break;
      case "--review":
        reviewPath = takeValue(args, i, "--review");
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

  if (!sessionId) {
    throw new Error("--session is required");
  }
  if (!cwd) {
    throw new Error("--cwd is required");
  }
  if (!reviewPath) {
    throw new Error("--review is required");
  }

  return {
    sessionId,
    cwd: path.resolve(cwd),
    reviewPath: path.resolve(reviewPath),
    target,
  };
}

async function run(config: Config): Promise<void> {
  const review = await readFile(config.reviewPath, "utf8");

  const prompt = `An independent read-only review of ${config.target} produced the findings below.

Review findings:
${review}

Reinspect the relevant source. Address every valid actionable finding. If a finding is invalid, explain the concrete evidence instead of changing code blindly.

Do not run shell commands. Do not commit; leave corrections for user review.`;

  let result: SDKResultMessage | undefined;
  for await (const message of query({
    prompt,
    options: {
      cwd: config.cwd,
      resume: config.sessionId,
      maxTurns: 100,
      permissionMode: "acceptEdits",
      tools: ["Read", "Edit", "Write", "Glob", "Grep"],
      settingSources: ["user", "project", "local"],
    },
  })) {
    if (message.type === "result") {
      result = message;
    }
  }

  if (!result) {
    throw new Error("Claude ended without a result");
  }
  if (result.subtype !== "success") {
    throw new Error(`Claude failed: ${result.errors.join("; ")}`);
  }

  console.log(
    `CLAUDE_FEEDBACK_COMPLETE ${JSON.stringify({
      sessionId: result.session_id,
      response: result.result,
    })}`,
  );
}

async function main(): Promise<void> {
  try {
    const config = parseArgs(process.argv.slice(2));
    if (!config) {
      console.log(usage());
      return;
    }
    await run(config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`send-claude-feedback: ${message}`);
    process.exitCode = 1;
  }
}

await main();
