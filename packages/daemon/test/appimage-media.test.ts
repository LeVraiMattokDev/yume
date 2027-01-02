import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it.runIf(process.platform === "linux")("rejects empty and incomplete AppDir plugin sets", () => {
  const root = mkdtempSync(join(tmpdir(), "media check-"));
  const dir = join(root, "usr/lib/gstreamer-1.0");
  const check = () => spawnSync("bash", [join(import.meta.dirname, "../../../scripts/check-appimage-media.sh"), root], { encoding: "utf8" });
  try {
    mkdirSync(dir, { recursive: true });
    expect(check()).toMatchObject({ status: 1, stdout: "GStreamer plugins: 0\n" });
    for (const name of ["coreelements", "playback", "app", "typefindfunctions", "isomp4", "matroska", "vpx", "audioconvert", "audioresample", "autodetect", "alsa", "pulseaudio"]) {
      writeFileSync(join(dir, `libgst${name}.so`), "");
    }
    expect(check()).toMatchObject({ status: 1, stderr: expect.stringContaining("libgstlibav.so") });
    writeFileSync(join(dir, "libgstlibav.so"), "");
    expect(check()).toMatchObject({ status: 0, stdout: "GStreamer plugins: 13\n" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
