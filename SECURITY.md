# Security policy

## Supported versions

Security fixes go to the `main` branch and the latest release. Older releases are not patched.

| Version | Supported |
| --- | --- |
| `main` | Yes |
| Latest release | Yes |
| Older releases | No |

## Reporting a vulnerability

Report vulnerabilities privately by email to **contact@mattok.ch**. Do not open a public issue, pull request or discussion.

Please include:

- A description of the issue and its impact
- Steps to reproduce, or a proof of concept
- The affected version or commit, your OS, and whether the daemon runs locally or in remote mode
- Any suggested fix, if you have one

## What to expect

- An acknowledgment within a few days.
- An assessment and, if confirmed, a plan for a fix. You will be kept informed of progress.
- Credit in the release notes once the fix ships, unless you prefer to stay anonymous.

Please give a reasonable amount of time to fix the issue before any public disclosure.

## Scope notes

These areas are the most sensitive:

- **Daemon token.** A random 256-bit token in `~/.yume/token` (mode 0600) protects both the WebSocket and `/mcp`. Anything that leaks it, bypasses the check or weakens the comparison is in scope.
- **`/mcp` endpoint.** It lets an assistant create threads, send messages and answer approvals, so it can run agents with the permissions of the daemon's user. Authorization bypasses or ways to escalate a thread's execution mode are in scope.
- **Phone pairing.** `POST /pair` gives the daemon token for a one time code. Guessing or reusing a code, pairing or loading the app through Tailscale Funnel, reading files outside the built app and another site passing the origin check are in scope.
- **Phone keys.** The mobile app gets a key of its own from `POST /pair`, never the token. Signing in with a removed key, a phone that starts a pairing, opens the tunnel or removes another phone, and a key that leaks to an address that is not the daemon are in scope. A paired phone is trusted like the desktop app: it answers requests and has the terminal.
- **Public tunnel.** Closed until the user opens it, it leads to a gateway that only pairs phones and connects them. Reaching anything else through it (`/mcp`, the web app, the token over the WebSocket) is in scope.
- **Notifications.** They go through Expo, Google and Apple. Anything more than the title and the id of a thread, and the id of the computer, in them is in scope.
- **Remote mode.** With `--remote` the daemon listens on `0.0.0.0` and must sit behind TLS. Issues with origin filtering (`--allow-origin`) or with the documented tunnel and reverse proxy setups are in scope.

Out of scope: actions taken by an agent you ran in **Full access** mode, and issues in the agent CLIs themselves (report those to their vendors).
