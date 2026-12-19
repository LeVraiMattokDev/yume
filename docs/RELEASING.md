# Releasing

Releases are built by [`.github/workflows/release.yml`](../.github/workflows/release.yml) on a Windows runner. A tag `vX.Y.Z` produces a draft GitHub release with:

- `Yume_X.Y.Z_x64-setup.exe`: the NSIS installer, with the daemon and its own Node bundled;
- `Yume_X.Y.Z_x64-setup.exe.sig`: the update signature;
- `latest.json`: read by installed apps to find updates.

Installed apps read `https://github.com/LeVraiMattokDev/yume/releases/latest/download/latest.json`. Drafts and prereleases are not "latest", so nothing reaches users until the release is published.

## One time setup

1. Generate the update signing keys, on your own machine:

   ```bash
   pnpm tauri signer generate -w ~/.tauri/yume.key
   ```

   Keep `~/.tauri/yume.key` and its password safe (password manager, backup). If they are lost, installed apps can never be updated again and users have to reinstall by hand.

2. In the repository settings, Secrets and variables, Actions:
   - secret `TAURI_SIGNING_PRIVATE_KEY`: content of `~/.tauri/yume.key`;
   - secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: its password (empty if none);
   - variable `TAURI_UPDATER_PUBKEY`: content of `~/.tauri/yume.key.pub`.

   With the GitHub CLI:

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/yume.key
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   gh variable set TAURI_UPDATER_PUBKEY < ~/.tauri/yume.key.pub
   ```

The public key is baked into each build. Changing keys later means one manual reinstall for everyone.

## Each release

1. In a pull request, bump `version` in `apps/desktop/package.json` (the Tauri config reads it). Merge it.
2. Tag the merge commit on `main` and push the tag:

   ```bash
   git switch main && git pull
   git tag v0.2.0
   git push origin v0.2.0
   ```

3. Wait for the Release workflow (about 15 minutes), check the draft release, edit the notes, then **Publish**. Installed apps see the update on their next check.

The workflow fails early if the tag does not match the app version or if the signing secret is missing.

## Test builds

Pull requests that touch the desktop shell, the daemon bundle or the release workflow build the installer too, signed with a throwaway key. The `.exe` is attached to the workflow run as an artifact. These builds never find updates.

## Notes

- The installer is not code signed, so Windows SmartScreen shows a warning on first run. A code signing certificate would remove it.
- Before installing an update, the app stops the local daemon so Windows can replace its files. The new version starts it again.
- Local `pnpm tauri build` does not include the updater and needs no key.
