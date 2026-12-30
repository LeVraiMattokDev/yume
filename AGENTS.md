# Contributing to Yume

Read CONTRIBUTING.md before making changes. Keep repository text in English even when the conversation is in another language.

- Write each non-merge commit subject and PR title as an English Conventional Commit. Prefer `type(scope): description`, e.g. `fix(mobile): restore thread selection`. Check the actual title on GitHub after creating or editing a PR.
- For meaningful AI work, end the commit with a blank line followed by `Assisted-by: TOOL:MODEL`. Use the exact reported model ID only. If unavailable, use the tool alone, e.g. `Assisted-by: Codex`. Reserve `Co-authored-by` for people.
- Use the PR template and include **What changed** for Nightly. Run the checks in CONTRIBUTING.md.
- Only merge with explicit maintainer approval. Before squashing, verify the final subject matches the approved conventional title and keep **What changed** and all distinct AI trailers. Never rewrite main without explicit maintainer approval.
