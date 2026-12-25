import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import tauriConf from "../../src-tauri/tauri.conf.json";
import cargoToml from "../../src-tauri/Cargo.toml?raw";
import daemonVersion from "../../../../packages/daemon/src/version.ts?raw";
import { de } from "../i18n/de.ts";
import { en } from "../i18n/en.ts";
import { es } from "../i18n/es.ts";
import { fr } from "../i18n/fr.ts";
import {
  APP_VERSION,
  RELEASES,
  SEEN_KEY,
  SEEN_NOTES_KEY,
  markReleasesSeen,
  notesFingerprint,
  releasesToAnnounce,
  unseenReleases,
  type SeenStorage,
} from "./whats-new.ts";

function memory(initial: Record<string, string> = {}): SeenStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/** One app start: what shows, then the user dismisses it (as `dismissWhatsNew` does). */
function start(storage: SeenStorage, current: string, hasHistory: boolean | null = true) {
  const shown = releasesToAnnounce(storage, hasHistory, current) ?? [];
  markReleasesSeen(storage, current);
  return shown;
}

describe("what's new", () => {
  it("shows every release installed since the last one seen, newest first", () => {
    expect(unseenReleases({ seen: "0.2.0", current: "0.2.2", usedBefore: true })).toEqual(["0.2.2", "0.2.1"]);
    expect(unseenReleases({ seen: "0.2.1", current: "0.2.2", usedBefore: true })).toEqual(["0.2.2"]);
  });

  it("does not remember anything until the notes are dismissed", () => {
    const storage = memory({ [SEEN_KEY]: "0.2.0", "yume.theme": '"day"' });
    expect(releasesToAnnounce(storage, null, "0.2.1")).toEqual(["0.2.1"]);
    // App closed, panel open, reconnect: nothing was consumed, the next start still shows them.
    expect(storage.getItem(SEEN_KEY)).toBe("0.2.0");
    expect(releasesToAnnounce(storage, true, "0.2.1")).toEqual(["0.2.1"]);
  });

  it("shows nothing again once dismissed", () => {
    const storage = memory({ [SEEN_KEY]: "0.2.0" });
    expect(start(storage, "0.2.1")).toEqual(["0.2.1"]);
    expect(start(storage, "0.2.1")).toEqual([]);
    expect(start(storage, "0.2.2")).toEqual(["0.2.2"]);
    expect(start(storage, "0.2.2")).toEqual([]);
  });

  it("covers the 0.2.0 to 0.2.1 update that showed nothing", () => {
    // 0.2.0 stored the version it ran; the next version must announce itself at its first start.
    const storage = memory({ [SEEN_KEY]: "0.2.0", "yume.theme": '"day"', "yume.locale": '"fr"' });
    expect(releasesToAnnounce(storage, null, "0.2.1")).toEqual(["0.2.1"]);
  });

  it("decides without the daemon when the device already ran Yume", () => {
    expect(releasesToAnnounce(memory({ [SEEN_KEY]: "0.2.1" }), null, "0.2.2")).toEqual(["0.2.2"]);
    expect(releasesToAnnounce(memory({ "yume.panels": "{}" }), null, "0.2.2")).toEqual(["0.2.2", "0.2.1", "0.2.0"]);
  });

  it("waits for the daemon on a device with no trace, then trusts its history", () => {
    const storage = memory();
    expect(releasesToAnnounce(storage, null, "0.2.2")).toBeNull();
    expect(releasesToAnnounce(storage, true, "0.2.2")).toEqual(["0.2.2", "0.2.1", "0.2.0"]);
  });

  it("shows nothing on a fresh install, then announces the next update", () => {
    const storage = memory();
    expect(start(storage, "0.2.1", false)).toEqual([]);
    expect(storage.getItem(SEEN_KEY)).toBe("0.2.1");
    expect(start(storage, "0.2.2", false)).toEqual(["0.2.2"]);
  });

  it("shows nothing after a downgrade and keeps the higher version", () => {
    const storage = memory({ [SEEN_KEY]: "0.2.2" });
    expect(start(storage, "0.2.1")).toEqual([]);
    expect(storage.getItem(SEEN_KEY)).toBe("0.2.2");
  });

  it("shows a version again when a preview build of it had other notes", () => {
    const storage = memory({ [SEEN_KEY]: "0.2.2", [SEEN_NOTES_KEY]: "preview" });
    expect(releasesToAnnounce(storage, true, "0.2.2")).toEqual(["0.2.2"]);
    markReleasesSeen(storage, "0.2.2");
    expect(storage.getItem(SEEN_NOTES_KEY)).toBe(notesFingerprint("0.2.2"));
    expect(releasesToAnnounce(storage, true, "0.2.2")).toEqual([]);
    // Older versions stored no fingerprint: nothing to compare, nothing shown twice.
    expect(releasesToAnnounce(memory({ [SEEN_KEY]: "0.2.2" }), true, "0.2.2")).toEqual([]);
  });

  it("skips versions without notes and never announces a version newer than the app", () => {
    expect(unseenReleases({ seen: "0.2.1", current: "0.2.1", usedBefore: true })).toEqual([]);
    expect(unseenReleases({ seen: "0.1.0", current: "0.2.0", usedBefore: true })).toEqual(["0.2.0"]);
  });
});

describe("release notes and versions", () => {
  it("has notes for the app version", () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(RELEASES[0]).toBe(APP_VERSION);
  });

  it("keeps the app, the Tauri shell and the daemon on the same version", () => {
    expect(tauriConf.version).toBe("../package.json");
    expect(cargoToml).toMatch(new RegExp(`^version = "${pkg.version.replace(/\./g, "\\.")}"$`, "m"));
    expect(daemonVersion).toContain(`const VERSION = "${pkg.version}";`);
  });

  it("has the same notes in every language", () => {
    for (const version of RELEASES) {
      const source = en.whatsNew.notes[version];
      expect(source.added.length).toBeGreaterThan(0);
      for (const messages of [fr, de, es]) {
        const notes = messages.whatsNew.notes[version];
        expect(notes.added).toHaveLength(source.added.length);
        expect(notes.fixed).toHaveLength(source.fixed.length);
        for (const line of [...notes.added, ...notes.fixed]) expect(line.trim()).not.toBe("");
      }
    }
  });
});
