import { readFrameMessage } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { frameUrl } from "./frame.ts";

describe("frameUrl", () => {
  it("sits next to the daemon's WebSocket", () => {
    expect(frameUrl("ws://127.0.0.1:7420/ws", "ui")).toBe("http://127.0.0.1:7420/frame/ui");
    expect(frameUrl("wss://yume.example.com/ws", "artifact")).toBe("https://yume.example.com/frame/artifact");
    expect(frameUrl("wss://example.com/yume/ws", "ui")).toBe("https://example.com/yume/frame/ui");
  });
});

describe("readFrameMessage", () => {
  it("keeps what a page may say", () => {
    expect(readFrameMessage({ type: "ready", extra: 1 })).toEqual({ type: "ready" });
    expect(readFrameMessage({ type: "escape" })).toEqual({ type: "escape" });
    expect(readFrameMessage({ type: "size", height: 240 })).toEqual({ type: "size", height: 240 });
    expect(readFrameMessage({ type: "send", text: "  Book the 9:40 train " })).toEqual({ type: "send", text: "Book the 9:40 train" });
  });

  it("drops the rest", () => {
    for (const data of [null, "ready", { type: "size", height: "9" }, { type: "send", text: "  " }, { type: "open", url: "javascript:alert(1)" }, { type: "open", url: "/about" }, { type: "other" }]) {
      expect(readFrameMessage(data)).toBeNull();
    }
  });
});
