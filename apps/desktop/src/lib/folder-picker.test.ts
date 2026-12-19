import { describe, expect, it } from "vitest";
import { canPickFolder } from "./folder-picker.ts";

describe("canPickFolder", () => {
  it("offers the picker for a local daemon on this machine", () => {
    for (const url of ["ws://127.0.0.1:7420/ws", "ws://localhost:7420/ws", "ws://[::1]:7420/ws"]) {
      expect(canPickFolder(url, "local", true)).toBe(true);
    }
  });

  it("never offers it for a remote daemon, even through an SSH tunnel on 127.0.0.1", () => {
    expect(canPickFolder("ws://127.0.0.1:7420/ws", "remote", true)).toBe(false);
    expect(canPickFolder("ws://localhost:7420/ws", "remote", true)).toBe(false);
    expect(canPickFolder("wss://yume.example.com/ws", "remote", true)).toBe(false);
  });

  it("needs the app, a loopback address and a known mode", () => {
    expect(canPickFolder("ws://127.0.0.1:7420/ws", "local", false)).toBe(false);
    expect(canPickFolder("ws://192.168.1.20:7420/ws", "local", true)).toBe(false);
    expect(canPickFolder("ws://127.0.0.1:7420/ws", undefined, true)).toBe(false);
    expect(canPickFolder(undefined, "local", true)).toBe(false);
    expect(canPickFolder("not a url", "local", true)).toBe(false);
  });
});
