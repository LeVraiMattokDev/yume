import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { daemonDataDir, xdgCacheHome, xdgConfigHome, xdgDataHome } from "../src/paths.ts";

describe("portable paths", () => {
  it("keeps the daemon store under the home directory unless YUME_DATA_DIR is set", () => {
    expect(daemonDataDir({}, "/home/me")).toBe(join("/home/me", ".yume"));
    expect(daemonDataDir({ YUME_DATA_DIR: "/srv/yume" }, "/home/me")).toBe("/srv/yume");
  });

  it("uses XDG directories on Unix", () => {
    if (process.platform === "win32") return;
    expect(xdgDataHome({}, "/home/me")).toBe(join("/home/me", ".local", "share"));
    expect(xdgConfigHome({}, "/home/me")).toBe(join("/home/me", ".config"));
    expect(xdgCacheHome({}, "/home/me")).toBe(join("/home/me", ".cache"));
    expect(xdgDataHome({ XDG_DATA_HOME: "/data" }, "/home/me")).toBe("/data");
  });
});
