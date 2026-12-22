import { afterEach, describe, expect, it, vi } from "vitest";
import { heard, Looker } from "../src/design/look.ts";

describe("what a page tells", () => {
  it("is read when it is a message of the frame, and dropped otherwise", () => {
    expect(heard('{"type":"error","message":"x is not defined"}')).toEqual({ type: "error", message: "x is not defined" });
    for (const payload of ["null", "3", "[]", "not json", '{"type":"error"}', undefined]) expect(heard(payload), String(payload)).toBeNull();
  });
});

describe("Looker", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens no browser once stopped, for the looks that wait and the next ones", async () => {
    vi.stubEnv("YUME_BROWSER_BIN", "/no/such/browser");
    const looker = new Looker();
    const look = () => looker.look("http://127.0.0.1/frame/artifact/page", { kind: "html", content: "<p>Hi</p>" }, ["phone"]);
    await expect(look()).rejects.toThrow("No browser on this machine");
    const waiting = [look(), look()].map((l) => expect(l).rejects.toThrow("Yume is closing"));
    await looker.stop();
    await Promise.all([...waiting, expect(look()).rejects.toThrow("Yume is closing")]);
  });
});
