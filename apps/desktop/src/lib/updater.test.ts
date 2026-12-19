import { afterEach, describe, expect, it, vi } from "vitest";

/** The updater plugin as the test sets it: a check that answers or throws. */
const plugin = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: plugin.check }));
vi.mock("./connection.ts", () => ({ isTauri: () => true }));

async function fresh() {
  vi.resetModules();
  return import("./updater.ts");
}

afterEach(() => plugin.check.mockReset());

describe("isMissingUpdater", () => {
  it("recognizes a build without the updater", async () => {
    const { isMissingUpdater } = await fresh();
    for (const error of ["plugin updater not found", "updater.check not allowed. Plugin not found", "updater.check not allowed. Command not found", "Command plugin:updater|check not found"]) {
      expect(isMissingUpdater(error), error).toBe(true);
    }
  });

  it("never hides a real failure", async () => {
    const { isMissingUpdater } = await fresh();
    for (const error of [
      "Could not fetch a valid release JSON from the remote",
      "the platform `windows-x86_64` was not found on the response `platforms` object",
      "error sending request for url (https://github.com/o/r/releases/latest/download/latest.json)",
      "updater error: signature verification failed",
      "Download request failed with status: 404 Not Found",
      "plugin dialog not found",
    ]) {
      expect(isMissingUpdater(error), error).toBe(false);
    }
  });
});

describe("checkForUpdates", () => {
  it("reports a failed check and lets the user try again", async () => {
    const updater = await fresh();
    plugin.check.mockRejectedValueOnce(new Error("Download request failed with status: 404 Not Found"));
    await updater.checkForUpdates();
    expect(updater.getUpdateState()).toEqual({ kind: "error", error: "Download request failed with status: 404 Not Found" });

    plugin.check.mockResolvedValueOnce(null);
    await updater.checkForUpdates();
    expect(updater.getUpdateState()).toMatchObject({ kind: "current" });
  });

  it("keeps a plain string error as it is", async () => {
    const updater = await fresh();
    plugin.check.mockRejectedValueOnce("the platform `windows-x86_64` was not found on the response `platforms` object");
    await updater.checkForUpdates();
    expect(updater.getUpdateState()).toMatchObject({ kind: "error" });
  });

  it("goes quiet on a build without the updater", async () => {
    const updater = await fresh();
    plugin.check.mockRejectedValueOnce("plugin updater not found");
    await updater.checkForUpdates();
    expect(updater.getUpdateState()).toEqual({ kind: "unsupported" });
  });
});
