#!/usr/bin/env node

import { query, type Options, type SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { Codex, type Thread } from "@openai/codex-sdk";
import { readFileSync } from "node:fs";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

type ReviewVerdict = "pass" | "changes_requested";

type Review = {
  verdict: ReviewVerdict;
  summary: string;
  findings: Array<{
    severity: "blocking" | "major" | "minor";
    file: string;
    line: number;
    message: string;
  }>;
};

type Config = {
  cwd: string;
  task: string;
  maxRounds: number;
  allowShell: boolean;
  claudeModel?: string;
  codexModel?: string;
  statePath: string;
};

type State = {
  version: 1;
  cwd: string;
  task: string;
  phase: "starting" | "claude_complete" | "review_complete" | "complete" | "failed";
  round: number;
  claudeSessionId?: string;
  codexThreadId?: string;
  lastReview?: Review;
  updatedAt: string;
};

const reviewSchema = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["pass", "changes_requested"] },
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["blocking", "major", "minor"] },
          file: { type: "string" },
          line: { type: "integer", minimum: 0 },
          message: { type: "string" },
        },
        required: ["severity", "file", "line", "message"],
        additionalProperties: false,
      },
    },
  },
  required: ["verdict", "summary", "findings"],
  additionalProperties: false,
} as const;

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

function defaultStatePath(cwd: string): string {
  const digest = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  return path.join(os.tmpdir(), "tillpass", `${digest}.json`);
}

function usage(): string {
  return `Usage:
  tillpass --cwd <repository> --task <instructions> [options]
  tillpass --cwd <repository> --task-file <path> [options]

Options:
  --max-rounds <n>      Maximum Claude fix rounds (default: 3)
  --claude-model <id>   Override the Claude model
  --codex-model <id>    Override the Codex model
  --allow-shell         Let Claude use shell commands
  --state <path>        State file (default: under the OS temp directory)
  --version             Show version
  --help                Show this help

The target must be a Git repository. Codex reviews in a read-only sandbox.
Claude may edit files (acceptEdits) but cannot run shell commands unless
--allow-shell is set. The state file stores the task text and session IDs.`;
}

function takeValue(args: string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

type ParseResult =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "config"; config: Config };

async function parseArgs(args: string[]): Promise<ParseResult> {
  if (args.includes("--help") || args.includes("-h")) {
    return { kind: "help" };
  }
  if (args.includes("--version") || args.includes("-v")) {
    return { kind: "version" };
  }

  let cwd = "";
  let task = "";
  let taskFile = "";
  let maxRounds = 3;
  let allowShell = false;
  let claudeModel: string | undefined;
  let codexModel: string | undefined;
  let statePath: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    switch (args[i]) {
      case "--cwd":
        cwd = takeValue(args, i, "--cwd");
        i += 1;
        break;
      case "--task":
        task = takeValue(args, i, "--task");
        i += 1;
        break;
      case "--task-file":
        taskFile = takeValue(args, i, "--task-file");
        i += 1;
        break;
      case "--max-rounds":
        maxRounds = Number.parseInt(takeValue(args, i, "--max-rounds"), 10);
        i += 1;
        break;
      case "--claude-model":
        claudeModel = takeValue(args, i, "--claude-model");
        i += 1;
        break;
      case "--codex-model":
        codexModel = takeValue(args, i, "--codex-model");
        i += 1;
        break;
      case "--state":
        statePath = path.resolve(takeValue(args, i, "--state"));
        i += 1;
        break;
      case "--allow-shell":
        allowShell = true;
        break;
      default:
        throw new Error(`Unknown option: ${args[i]}`);
    }
  }

  if (!cwd) {
    throw new Error("--cwd is required");
  }
  if (task && taskFile) {
    throw new Error("Use either --task or --task-file, not both");
  }
  if (taskFile) {
    task = await readFile(path.resolve(taskFile), "utf8");
  }
  if (!task.trim()) {
    throw new Error("--task or --task-file is required");
  }
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 20) {
    throw new Error("--max-rounds must be an integer from 1 to 20");
  }

  const resolvedCwd = path.resolve(cwd);
  return {
    kind: "config",
    config: {
      cwd: resolvedCwd,
      task: task.trim(),
      maxRounds,
      allowShell,
      claudeModel,
      codexModel,
      statePath: statePath ?? defaultStatePath(resolvedCwd),
    },
  };
}

async function assertGitRepository(cwd: string): Promise<void> {
  await access(cwd);
  await access(path.join(cwd, ".git"));
}

async function saveState(statePath: string, state: State): Promise<void> {
  await mkdir(path.dirname(statePath), { recursive: true });
  const temporaryPath = `${statePath}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await rename(temporaryPath, statePath);
}

function claudeOptions(config: Config, resume?: string): Options {
  const tools = ["Read", "Edit", "Write", "Glob", "Grep"];
  if (config.allowShell) {
    tools.push("Bash");
  }

  return {
    cwd: config.cwd,
    model: config.claudeModel,
    resume,
    maxTurns: 100,
    permissionMode: "acceptEdits",
    tools,
    settingSources: ["user", "project", "local"],
  };
}

async function runClaude(
  config: Config,
  prompt: string,
  resume?: string,
): Promise<{ sessionId: string; response: string }> {
  let result: SDKResultMessage | undefined;

  for await (const message of query({
    prompt,
    options: claudeOptions(config, resume),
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

  return { sessionId: result.session_id, response: result.result };
}

function parseReview(response: string): Review {
  const parsed = JSON.parse(response) as Review;
  if (
    (parsed.verdict !== "pass" && parsed.verdict !== "changes_requested") ||
    !Array.isArray(parsed.findings)
  ) {
    throw new Error("Codex returned an invalid review");
  }
  if (parsed.verdict === "pass" && parsed.findings.length > 0) {
    throw new Error("Codex returned findings with a pass verdict");
  }
  if (parsed.verdict === "changes_requested" && parsed.findings.length === 0) {
    throw new Error("Codex requested changes without findings");
  }
  return parsed;
}

async function runReview(thread: Thread, prompt: string): Promise<Review> {
  const turn = await thread.run(prompt, { outputSchema: reviewSchema });
  return parseReview(turn.finalResponse);
}

function initialClaudePrompt(task: string, allowShell: boolean): string {
  return `You are the implementation agent. Implement the task in the current repository.

Task:
${task}

Follow every repository instruction file. Keep changes within the requested scope. Do not commit.
${allowShell ? "Use shell commands cautiously. Run verification only when the task explicitly requests it." : "Shell access is disabled. Make changes using file tools and static inspection."}
Finish with a concise summary of changed files and any verification performed.`;
}

function reviewPrompt(task: string): string {
  return `Act as an independent, defect-first code reviewer.

Original task:
${task}

Review the current Git working tree changes against that task. Inspect the diff and relevant surrounding code. Do not modify files. Report only actionable correctness, security, data-loss, or regression findings. Do not fail the review for style preferences or optional cleanup.

Return "pass" only when there are no actionable findings. Use line 0 when a precise line is unavailable.`;
}

function fixPrompt(task: string, review: Review): string {
  return `Codex completed an independent review of your implementation.

Original task:
${task}

Review:
${JSON.stringify(review, null, 2)}

Address every actionable finding in the repository. Reinspect the surrounding code so fixes do not introduce regressions. Do not commit. If a finding is incorrect, leave the code unchanged for that finding and explain the concrete reason in your final response.`;
}

async function markFailed(statePath: string, state: State): Promise<void> {
  await saveState(statePath, {
    ...state,
    phase: "failed",
    updatedAt: new Date().toISOString(),
  });
}

async function run(config: Config): Promise<void> {
  await assertGitRepository(config.cwd);

  let state: State = {
    version: 1,
    cwd: config.cwd,
    task: config.task,
    phase: "starting",
    round: 1,
    updatedAt: new Date().toISOString(),
  };
  await saveState(config.statePath, state);
  console.warn(
    `tillpass: writing state to ${config.statePath} (includes task text and session IDs)`,
  );

  try {
    console.log(`[1/${config.maxRounds}] Claude is implementing...`);
    const implementation = await runClaude(
      config,
      initialClaudePrompt(config.task, config.allowShell),
    );
    console.log(implementation.response);

    state = {
      ...state,
      phase: "claude_complete",
      claudeSessionId: implementation.sessionId,
      updatedAt: new Date().toISOString(),
    };
    await saveState(config.statePath, state);

    const codex = new Codex();
    const thread = codex.startThread({
      workingDirectory: config.cwd,
      sandboxMode: "read-only",
      approvalPolicy: "never",
      model: config.codexModel,
      modelReasoningEffort: "high",
    });

    for (let round = 1; round <= config.maxRounds; round += 1) {
      console.log(`[${round}/${config.maxRounds}] Codex is reviewing...`);
      const review = await runReview(thread, reviewPrompt(config.task));
      console.log(JSON.stringify(review, null, 2));

      state = {
        ...state,
        phase: "review_complete",
        round,
        codexThreadId: thread.id ?? undefined,
        lastReview: review,
        updatedAt: new Date().toISOString(),
      };
      await saveState(config.statePath, state);

      if (review.verdict === "pass") {
        state = {
          ...state,
          phase: "complete",
          updatedAt: new Date().toISOString(),
        };
        await saveState(config.statePath, state);
        console.log("Codex approved the implementation.");
        return;
      }

      if (round === config.maxRounds) {
        throw new Error(`Review still has findings after ${config.maxRounds} rounds`);
      }

      console.log(`[${round + 1}/${config.maxRounds}] Sending review back to Claude...`);
      const fix = await runClaude(
        config,
        fixPrompt(config.task, review),
        state.claudeSessionId,
      );
      console.log(fix.response);

      state = {
        ...state,
        phase: "claude_complete",
        round: round + 1,
        claudeSessionId: fix.sessionId,
        updatedAt: new Date().toISOString(),
      };
      await saveState(config.statePath, state);
    }
  } catch (error) {
    await markFailed(config.statePath, state);
    throw error;
  }
}

async function main(): Promise<void> {
  try {
    const parsed = await parseArgs(process.argv.slice(2));
    if (parsed.kind === "help") {
      console.log(usage());
      return;
    }
    if (parsed.kind === "version") {
      console.log(packageVersion());
      return;
    }
    await run(parsed.config);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`tillpass: ${message}`);
    process.exitCode = 1;
  }
}

await main();
