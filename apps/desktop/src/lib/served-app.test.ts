import { describe, expect, it } from "vitest";
import { codeOfHash, socketUrl } from "./served-app.ts";

describe("the app served by the daemon", () => {
  it("reaches the daemon that served it", () => {
    expect(socketUrl({ protocol: "https:", host: "pc.tail1234.ts.net" })).toBe("wss://pc.tail1234.ts.net/ws");
    expect(socketUrl({ protocol: "http:", host: "127.0.0.1:7420" })).toBe("ws://127.0.0.1:7420/ws");
  });

  it("reads the code of a pairing link, and nothing else", () => {
    expect(codeOfHash("#pair=ABCD2345")).toBe("ABCD2345");
    expect(codeOfHash("#pair=")).toBeNull();
    expect(codeOfHash("#pair=a b")).toBeNull();
    expect(codeOfHash("#section")).toBeNull();
    expect(codeOfHash("")).toBeNull();
  });
});
