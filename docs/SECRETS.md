# Local Yume vault

The API key is entered in a dedicated vault window, not in a thread. The proxy runs on the same computer as Yume. On Windows it uses a distinct standard account and DPAPI. On Linux it uses the Secret Service (GNOME Keyring or KWallet) through the Rust `keyring` helper, and stores vault files under `$XDG_DATA_HOME/yume-vault` (default `~/.local/share/yume-vault`). Headless file fallback is never automatic: set `YUME_VAULT_FILE_FALLBACK=1`. The vault then keeps the master key in a `0600` file and prints a warning. It never creates a replacement master key when vault data already exists.

The French Windows notes remain in [SECRETS.fr.md](SECRETS.fr.md).

## Security properties

These hold on Windows and Linux:

- Signed single-use requests, good for one minute.
- The proxy binds only to `127.0.0.1`.
- Each thread has its own grant token. The pairing code holds no secret.
- Budget is reserved atomically before a provider call.
- Revocation clears the stored key.
- Keys and secrets are never written to logs.
- The Linux vault writes a `0600` bootstrap file that posts a single-use nonce. After that nonce is accepted, the bootstrap file is deleted. The admin token is then held only in the vault page memory and sent as `X-Yume-Vault-Token`. It is not placed in the URL, logs, cookies, or browser opener arguments.
- If the vault proxy stops responding, the vault UI shows a restart message and disables Authorize, Refresh and Revoke.

A local administrator, or an agent that can control the vault session, can still bypass this protection. Do not paste a key into a thread, a terminal, or the clipboard of the agent session.

## Linux setup

1. Use a second standard user for the vault. From the agent account, note `whoami`.
2. Install Node.js 24 or later, and a Secret Service provider such as GNOME Keyring or KWallet. Secret Service access needs either the compiled `yume-vault-key` helper or `libsecret-tools` (`secret-tool`) on Ubuntu.
3. Copy `gateway/vault.mjs`, `gateway/proxy-pipe.mjs`, `gateway/store.mjs`, `gateway/main.mjs`, `gateway/service.mjs` and `gateway/vault.html` to a directory the agents cannot write, for example `/opt/yume-vault`. The script path, those files, the selected `yume-vault-key` helper, and every parent directory up to `/` must not be symbolic links, must not be owned by the agent account, and must not be group-writable or world-writable.
4. In the agent session, set `YUME_LOCAL_PROXY=1` for the daemon and restart Yume.
5. In the vault session:

```bash
node /opt/yume-vault/vault.mjs --agent-user agents
```

`--agent-user` is required. The vault compares numeric UIDs and refuses to start when the vault account is the agent account. `--allow-same-user` disables that isolation. It is insecure, prints a warning, and works only when `YUME_VAULT_INSECURE_DEV=1` or `YUME_VAULT_TEST=1`. Do not use it on a shared machine.

6. Keep the vault window open. If there is no graphical session, the vault prints the `0600` bootstrap file path. Open that file in the vault account browser. In a local desktop thread, use **Settings > Connection > OpenAI** to pair the thread, then paste the public code into the vault with a dedicated project key and a cap in USD cents.

Without Secret Service, set `YUME_VAULT_FILE_FALLBACK=1`. Values such as empty, `0`, or `false` do not enable the file store. Turning that flag off later does not migrate an existing `master.key` into Secret Service.

## Checks without spending

From the repository root:

```bash
node --test scripts/gateway.test.mjs
node scripts/vault-linux-selftest.mjs
node --test scripts/vault-linux.test.mjs
```

On Windows, with port 8787 free:

```powershell
powershell.exe -NoProfile -STA -File gateway/Vault.ps1 -SelfTest
```
