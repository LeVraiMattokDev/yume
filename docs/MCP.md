# Connect an assistant over MCP

The **MCP servers** screen shows the address, the token, a config to copy and remote connection recipes.

```json
{
  "mcpServers": {
    "yume": {
      "type": "http",
      "url": "http://127.0.0.1:7420/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

| Group | Tools |
| --- | --- |
| Discover | `list_projects`, `add_project`, `list_providers` (models, modes, capabilities), `list_threads` (filter, search, paging), `get_thread` |
| Start and write | `create_thread` (agent, model, mode, worktree, sub-thread, first message, attachments), `send_message` (`delivery`: `auto`, `now`, `queue`, `steer`), `send_queued_now`, `remove_queued_message`, `update_thread`, `interrupt_thread` |
| Follow | `wait_for_thread` (also returns on an approval request), `read_thread` (`before`/`after` cursors, `text` or `full` detail), `get_thread_activity` (tools and approvals, paged), `get_thread_changes` (git status and diff) |
| Approve and close | `list_approvals`, `respond_approval`, `settle_thread` (archives, optionally removes the worktree), `reopen_thread` |

Waits last at most 90 s by default so they pass through proxies. The assistant calls `wait_for_thread` again while the turn is still running. Attachments are sent as base64 or as an absolute path on the daemon machine (10 MB max).

## From another machine

The daemon listens on `127.0.0.1`. Pick one:

```bash
# SSH tunnel (nothing exposed), on the assistant's machine:
ssh -N -L 7420:127.0.0.1:7420 you@yume-local      # then http://127.0.0.1:7420/mcp
# Tailscale (HTTPS inside your tailnet; `funnel` instead of `serve` for a bot hosted on the internet):
tailscale serve --bg 7420                          # then https://yume-local.<tailnet>.ts.net/mcp
# Cloudflare quick tunnel (public, the token is the only protection):
cloudflared tunnel --url http://127.0.0.1:7420     # then https://<name>.trycloudflare.com/mcp
```

Behind a reverse proxy, for example Caddy:

```
yume.example.com {
  reverse_proxy 127.0.0.1:7420
}
```

Declare the public address so the UI shows it: `YUME_PUBLIC_URL=https://yume.example.com` or `--public-url https://yume.example.com`.
