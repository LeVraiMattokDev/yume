/**
 * Writes apps/desktop/src-tauri/tauri.updater.conf.json, merged into the Tauri config of
 * release builds with `--config`. Local builds skip it, so they need no signing key.
 *
 *   UPDATER_PUBKEY    public key from `pnpm tauri signer generate` (required)
 *   UPDATER_ENDPOINT  URL of latest.json (default: latest GitHub release of this repo)
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const pubkey = process.env.UPDATER_PUBKEY?.trim();
if (!pubkey) {
  console.error("UPDATER_PUBKEY is empty: set the TAURI_UPDATER_PUBKEY repository variable.");
  process.exit(1);
}
const endpoint =
  process.env.UPDATER_ENDPOINT?.trim() || "https://github.com/LeVraiMattokDev/yume/releases/latest/download/latest.json";

const config = {
  bundle: { createUpdaterArtifacts: true },
  plugins: {
    updater: {
      pubkey,
      endpoints: [endpoint],
      windows: { installMode: "passive" },
    },
  },
};

const out = resolve(import.meta.dirname, "../apps/desktop/src-tauri/tauri.updater.conf.json");
writeFileSync(out, JSON.stringify(config, null, 2) + "\n");
console.log(`[updater] ${out} (${endpoint})`);
