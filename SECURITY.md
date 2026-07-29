# Security policy

## What this tool does

tillpass drives AI agents that can edit files in a target Git repository.

- Claude runs with `permissionMode: acceptEdits` and may create or modify files without interactive approval.
- Shell access is off by default. `--allow-shell` adds Bash and can run arbitrary commands in `--cwd`.
- Codex review in the main CLI uses a read-only sandbox.
- State files store the full task text, Claude session ID, Codex thread ID, and latest review.

Run tillpass only against repositories and credentials you trust.

## Reporting a vulnerability

Open a private security advisory on the GitHub repository, or email the maintainer listed in `package.json`.

Please include:

1. A description of the issue
2. Steps to reproduce
3. Impact assessment
4. Any suggested fix

Do not open a public issue for unfixed security problems.
