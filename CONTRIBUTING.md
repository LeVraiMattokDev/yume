# Contributing to Yume

Thanks for your interest. This guide covers setup, checks and the rules for pull requests.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). To report a vulnerability, do not open an issue: see [SECURITY.md](SECURITY.md).

## Prerequisites

- Node 24 or later (CI uses Node 26)
- pnpm 10 or later (it switches by itself to the exact version pinned in `packageManager`)
- For the desktop app: Rust and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform
- At least one agent CLI to test real turns (`claude`, `codex`, `gemini`, `cursor-agent` or `agy`), or the demo agent (`--mock`)

## Local development

```bash
pnpm install
pnpm dev:daemon        # local daemon on ws://127.0.0.1:7420/ws
pnpm dev:ui            # UI in the browser at http://localhost:1420
pnpm tauri dev         # or the Tauri desktop app
```

To work on the UI without any agent quota, start the daemon with its demo agent (`--mock`, off otherwise) and seed some data:

```bash
pnpm --filter @yume/daemon start --mock
pnpm --filter @yume/daemon seed:demo
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces fit together.

## Before opening a pull request

Run all three and make sure they pass:

```bash
pnpm -r typecheck
pnpm -r test
pnpm -r build
```

CI runs the same commands on every pull request. It also runs `pnpm check:ui` in Chrome, `pnpm test:scripts` (no em dash or en dash, no color outside the palette in the mobile app) and `cargo check` on the desktop shell.

## Branches

Name branches with a type prefix:

- `feature/` new functionality
- `fix/` bug fixes
- `docs/` documentation only
- `chore/` tooling, dependencies, CI
- `refactor/` code changes with no behavior change

Example: `fix/queue-drain-after-error`.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/) in English, with the package as scope when it helps: `feat(daemon): add send-now for queued messages`, `fix(desktop): keep the terminal scrollback on reopen`, `docs: explain remote MCP recipes`.
- Keep commits small and focused. One logical change per commit.

Use the same format for the PR title. CI checks the title and each non-merge commit for `type(scope): description`. Use a package scope when relevant. The scope is optional and a breaking change can add `!` before the colon. Supported types are `feat`, `fix`, `build`, `chore`, `ci`, `docs`, `perf`, `refactor`, `revert`, `style` and `test`. Reviewers check English and AI attribution.

### Before confirming a squash

GitHub can use the only commit subject or the PR title. Check the actual squash subject against the approved English PR title, including after manual edits. Keep **What changed** in the body. Collect distinct [AI credits](#ai-assistance) from the commits and put them together at the end, separated from the body by a blank line.

## Pull requests

The core contributors have a clear direction for Yume. We may decline a patch or close a pull request even when the code works well. Please don't take that personally. We appreciate the time you put in. For larger changes, open an issue first so we can discuss whether the idea fits before you start coding.

- Leave Yume's version numbers alone. Only core contributors decide when to release and which version to use. Please don't propose a version bump in an issue, commit or pull request.
- Nobody pushes to `main` directly, except the maintainers. Every other change goes through a pull request, which GitHub only lets in once CI is green, and a maintainer merges it.
- Keep pull requests focused. Describe what changed and why.
- Every merge to `main` ships as a Nightly update, so always say what changed, even for a small fix. List it under **What changed** in the pull request, in plain words a Yume user understands ("Search now looks inside messages"). If users will not notice anything, say so. The maintainer keeps this list in the merge commit message.
- Visual changes need screenshots. Regenerate them with `pnpm screenshots`, which starts a demo of its own (see the Screenshots section in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)), and update `docs/screenshots/` when existing captures change. Run `pnpm check:ui` too when the composer or a picker changes.
- Update the docs (README, architecture) when behavior, commands or env vars change.

## Style rules

- English everywhere: code, comments, UI labels, docs, commit messages.
- Short UI labels. Prefer one or two words ("Send now", "Steer", "Allow").
- No em dash or en dash characters anywhere. Use commas, colons, parentheses or a new sentence.
- The desktop app uses Tauri v2 only. Do not add Electron.
- Match the existing design system in `packages/ui` (tokens, the five skies, the logo always keeps its original blue).

## AI assistance

AI coding tools are welcome. You remain the author of what you submit: read it, test it and be ready to explain it in review.

If a tool wrote a meaningful part of a change, please credit it with an `Assisted-by` trailer in the commit message, not `Co-authored-by`, which is for people:

```
Assisted-by: Claude Code:claude-sonnet-5-6
```

The format is `Assisted-by: TOOL[:MODEL]`. Include the exact model ID when the tool reports it for the work being credited. If only the tool is known, use `Assisted-by: Codex` for Codex. Do not infer a model from a picker, alias or current thread default. Preserve these credits when squashing commits. Small things like autocomplete or rephrasing don't need it, and you don't need to share your transcripts.

## Contributors page

Want to be listed on the contributors page? Once you have contributed:

1. Add your line at the end of the list in `apps/desktop/src/lib/contributors.ts`:

   ```ts
   { login: "your-username", role: "contributor" },
   ```

2. Download your GitHub picture, from the root of the repository. Name the file exactly like your `login`, uppercase letters included:

   ```bash
   curl -fL "https://github.com/your-username.png?size=160" -o "apps/desktop/public/contributors/your-username.png"
   ```

3. Check the result in the app: Settings > About > Contributors.

To see everyone who has contributed on GitHub (needs the [GitHub CLI](https://cli.github.com)):

```bash
gh api repos/LeVraiMattokDev/yume/contributors --paginate -q '.[] | [.login, .contributions] | @tsv'
```
