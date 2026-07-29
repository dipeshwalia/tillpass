# Contributing

Thanks for helping with tillpass.

## Development

Requires Node.js 18 or newer.

```bash
npm install
npm run typecheck
npm run build
npm test
npm run test:watch
```

Tests live in `test/` and run with Vitest. The main entrypoint is `src/tillpass.ts`. Helper scripts under `src/` are optional utilities for ad-hoc Claude or Codex sessions.

## Pull requests

1. Keep changes focused and scoped to the request.
2. Run `npm run typecheck`, `npm run build`, and `npm test` before opening a PR.
3. Update the README when behavior, flags, or security defaults change.
4. Do not commit secrets, personal machine paths, or tillpass state files.

## Code of conduct

By participating, you agree to follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
