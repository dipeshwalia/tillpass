# tillpass

<p align="center">
  <img src="assets/icon.svg" alt="tillpass icon" width="96" height="96" />
</p>

Claude implements, Codex reviews, loop till pass:

1. Claude implements a task.
2. Codex reviews the current Git diff in a read-only sandbox.
3. The review is sent back to the same Claude session.
4. The loop stops when Codex approves or the round limit is reached.

tillpass is not affiliated with Anthropic or OpenAI.

## Setup

Requires Node.js 18 or newer.

```bash
npm install
npm run build
```

### Authentication

Bring your own Claude Code and Codex credentials. Either:

- Stay logged in through the local Claude Code and Codex CLIs, or
- Set the environment variables those SDKs document for API access

Typical variables (confirm against current Anthropic and OpenAI docs):

- Claude Agent SDK: `ANTHROPIC_API_KEY`
- Codex SDK: `OPENAI_API_KEY`

This project depends on `@anthropic-ai/claude-agent-sdk` (Anthropic terms) and
`@openai/codex-sdk` (Apache-2.0). Users must accept the vendor terms that apply
to their accounts and API usage.

## Run

```bash
npm start -- \
  --cwd /path/to/git/repository \
  --task "Implement the requested change" \
  --max-rounds 3
```

For longer instructions:

```bash
npm start -- \
  --cwd /path/to/git/repository \
  --task-file /path/to/task.md
```

Claude gets file read and edit tools by default and auto-accepts edits
(`permissionMode: acceptEdits`). Add `--allow-shell` only when the task needs
terminal commands or verification:

```bash
npm start -- \
  --cwd /path/to/git/repository \
  --task-file /path/to/task.md \
  --allow-shell
```

Use `--claude-model` or `--codex-model` to override account defaults.

## State files

After each handoff, tillpass writes a state file under the OS temp directory
(override with `--state`). The file contains the task text, Claude session ID,
Codex thread ID, current round, and latest review. Treat it as sensitive and do
not commit it.

## Security notes

- Prefer a clean Git working tree or a throwaway branch.
- Avoid `--allow-shell` unless you trust the task and repository.
- Codex review in the main CLI uses `sandboxMode: read-only`.
- See [SECURITY.md](SECURITY.md) for reporting issues.

## Helper scripts

Optional utilities for ad-hoc sessions (not required for the main loop):

```bash
npm run review-existing -- --thread <id> --cwd /path/to/repo --target "change label"
npm run send-feedback -- --session <id> --cwd /path/to/repo --review ./review.json
```

`review-existing` requires the `codex` CLI on PATH and resumes an existing
thread. Prefer the main `tillpass` command for new runs.

## Development

```bash
npm run typecheck
npm run build
npm test
npm run test:watch
```

Tests use Vitest. See [CONTRIBUTING.md](CONTRIBUTING.md).
