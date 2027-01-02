# Releasing

The [Release workflow](../.github/workflows/release.yml) builds Windows x64 and Linux x86_64 in parallel. A tag `vX.Y.Z` produces a draft with both installers, their detached signatures and a shared `latest.json`. Both bundles include the daemon and Node.

- Windows uses the NSIS installer `Yume_X.Y.Z_x64-setup.exe`.
- Linux uses `Yume_X.Y.Z_amd64.AppImage`. Keep the executable in a writable directory so it can update itself.

The [manifest generator](../scripts/stable-manifest.mjs) checks both versions and signatures using [the release URL validator](../scripts/fix-latest-json.mjs). Each installer has a generic platform key and a bundle-specific key. Missing or ambiguous installers stop the workflow before it creates the draft. Run `pnpm test:scripts` to test the manifest.

Installed apps read `https://github.com/LeVraiMattokDev/yume/releases/latest/download/latest.json`. Drafts and prereleases are not "latest", so nothing reaches users until the release is published.

## Nightly

The [Nightly workflow](../.github/workflows/nightly.yml) builds every push to `main`. For another branch, start it by hand from the Actions page. It adds a `-nightly.g<short SHA>` suffix to the app and daemon versions on the runner. Artifacts stay in Actions for seven days.

Only `main` uses the release signing credentials below. The publish job checks that the commit is still the head of `main`, then uploads the Windows installer and Linux x86_64 AppImage before publishing a shared `latest.json` with both signatures to the rolling `nightly` prerelease. Keep this release marked as a prerelease to exclude it from Stable. A stable release containing the channel picker is needed for existing users to opt in. To test, switch channels in Settings > About, install a build, check its commit ID and switch back to Stable.

To opt in before the first stable release with the picker, close Yume and run the Windows installer or make the Linux AppImage executable and launch it from a writable directory. Use the assets from the rolling [Nightly release](https://github.com/LeVraiMattokDev/yume/releases/tag/nightly). With no saved preference, this build follows Nightly immediately.

The Linux runner sets the oldest system the AppImage starts on: built on Ubuntu 24.04, it targets glibc 2.39 or later. Ubuntu 22.04 and Debian 12 are too old. The native terminal module (node-pty) currently needs glibc 2.42, so on glibc 2.39 the integrated terminal uses its basic fallback. Update this requirement here and in the README when the runner changes.

Other branches produce isolated preview installers without signing credentials or automatic updates. Only install builds from trusted branches.

## One time setup

1. Generate the update signing keys, on your own machine (Node required, pnpm not needed):

   ```bash
   npx --yes @tauri-apps/cli@2 signer generate -w ~/.tauri/yume.key
   ```

   On Windows PowerShell:

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.tauri" | Out-Null
   npx --yes @tauri-apps/cli@2 signer generate -w "$HOME\.tauri\yume.key"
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

   On Windows PowerShell (`<` does not work there):

   ```powershell
   gh secret set TAURI_SIGNING_PRIVATE_KEY --body (Get-Content "$HOME\.tauri\yume.key" -Raw).Trim()
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   gh variable set TAURI_UPDATER_PUBKEY --body (Get-Content "$HOME\.tauri\yume.key.pub" -Raw).Trim()
   ```

   The password secret must match the password typed when generating the key.

The public key is baked into each build. Changing keys later means one manual reinstall for everyone.

## Each release

1. In a pull request, bump `version` in `apps/desktop/package.json` (the Tauri config reads it). Merge it.
2. Tag the merge commit on `main` and push the tag:

   ```bash
   git switch main && git pull
   git tag v0.2.0
   git push origin v0.2.0
   ```

3. Wait for the Release workflow (about 10 minutes), check the draft release, edit the notes, then **Publish**. Installed apps see the update on their next check.

The workflow fails early if the tag does not match the app version or if the signing secret is missing.

## Test builds

Pull requests that touch the desktop shell, the daemon bundle or the release workflow build both installers with temporary keys and exercise the same manifest generator. The workflow attaches the installers and signatures as artifacts. These builds never find updates.

## Notes

- The installer is not code signed, so Windows SmartScreen shows a warning on first run. A code signing certificate would remove it.
- Before installing an update, the app stops the local daemon so Windows can replace its files. The new version starts it again.
- Local `pnpm tauri build` does not include the updater and needs no key.
