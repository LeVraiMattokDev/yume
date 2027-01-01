# Local Yume vault

The API key is entered in a dedicated vault window, not in a thread. The proxy runs on the same computer as Yume. On Windows it uses a distinct standard account and DPAPI. On Linux it uses the Secret Service (GNOME Keyring or KWallet) and stores vault files under `$XDG_DATA_HOME/yume-vault` (default `~/.local/share/yume-vault`). Headless and CI sessions fall back to a `0600` file when no Secret Service is available, and the vault prints a warning. It never creates a replacement master key when vault data already exists.

The French Windows notes remain in [SECRETS.fr.md](SECRETS.fr.md).

## Security properties

These hold on Windows and Linux:

- Signed single-use requests, good for one minute.
- The proxy binds only to `127.0.0.1`.
- Each thread has its own grant token. The pairing code holds no secret.
- Budget is reserved atomically before a provider call.
- Revocation clears the stored key.
- Keys and secrets are never written to logs.
- The Linux vault admin token stays in a `0600` bootstrap file and an HttpOnly cookie. It is not placed in the URL, logs, or browser opener arguments.

A local administrator, or an agent that can control the vault session, can still bypass this protection. Do not paste a key into a thread, a terminal, or the clipboard of the agent session.

## Linux setup

1. Prefer a second standard user for the vault. From the agent account, note `whoami`.
2. Install Node.js 24 or later.
3. Copy `gateway/vault.mjs`, `gateway/store.mjs`, `gateway/main.mjs`, `gateway/service.mjs` and `gateway/vault.html` to a directory the agents cannot write, for example `/opt/yume-vault`.
4. In the agent session, set `YUME_LOCAL_PROXY=1` for the daemon and restart Yume.
5. In the vault session:

```bash
node /opt/yume-vault/vault.mjs --agent-user agents
```

6. Keep the vault window open. In a local desktop thread, use **Settings > Connection > OpenAI** to pair the thread, then paste the public code into the vault with a dedicated project key and a cap in USD cents.

Without a graphical session, set `YUME_VAULT_FILE_FALLBACK=1`. The vault then keeps the master key in the vault directory with mode `0600`.

## Checks without spending

From the repository root:

```bash
node --test scripts/gateway.test.mjs
node --test scripts/vault-linux.test.mjs
```

On Windows, with port 8787 free:

```powershell
powershell.exe -NoProfile -STA -File gateway/Vault.ps1 -SelfTest
```
