import { describe, expect, it, vi } from "vitest";
import { isCode, mergeAddresses, pairWith } from "../src/lib/pairing.ts";

const URL_ = "https://pc.tail1.ts.net";
const PHONE = { name: "Pixel", platform: "android" as const };
const answer = (status: number, body: unknown = {}) => (async () => Response.json(body, { status })) as unknown as typeof fetch;

describe("pairing", () => {
  it("trades a code, however it is typed, for a key", async () => {
    let sent: unknown;
    const request = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return Response.json({ deviceId: "dev_1", token: "key", computerId: "c1", computerName: "pc" });
    }) as unknown as typeof fetch;
    const paired = await pairWith(URL_, "abcd-2345", PHONE, request);
    expect(sent).toEqual({ url: `${URL_}/pair`, body: { code: "ABCD2345", device: PHONE } });
    expect(paired).toEqual({ token: "key", computer: { id: "c1", name: "pc", deviceId: "dev_1", addresses: [{ kind: null, url: URL_ }] } });
    // Never with the rest: it goes to the keychain.
    expect(JSON.stringify(paired.computer)).not.toContain("key");
  });

  it("says why it failed", async () => {
    await expect(pairWith(URL_, "x", PHONE, answer(403))).rejects.toMatchObject({ reason: "code" });
    await expect(pairWith(URL_, "x", PHONE, answer(404))).rejects.toMatchObject({ reason: "old" });
    await expect(pairWith(URL_, "x", PHONE, answer(502))).rejects.toMatchObject({ reason: "unreachable" });
    const down = (async () => Promise.reject(new TypeError("Network request failed"))) as unknown as typeof fetch;
    await expect(pairWith(URL_, "x", PHONE, down)).rejects.toMatchObject({ reason: "unreachable" });
  });

  it("gives up on an address that never answers", async () => {
    const patience = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    const silence = ((_url: string, { signal }: RequestInit) => new Promise((_, reject) => signal?.aborted && reject(signal.reason))) as unknown as typeof fetch;
    await expect(pairWith(URL_, "x", PHONE, silence)).rejects.toMatchObject({ reason: "unreachable" });
    patience.mockRestore();
  });

  it("refuses the token of a daemon that does not know phones", async () => {
    await expect(pairWith(URL_, "x", PHONE, answer(200, { token: "the token of everything" }))).rejects.toMatchObject({ reason: "old" });
  });

  it("knows a whole code", () => {
    expect(isCode("abcd 2345")).toBe(true);
    expect(isCode("ABCD-234")).toBe(false);
  });

  it("keeps the address that works, even one the computer does not know", () => {
    const tunnel = { kind: "tunnel" as const, url: "https://a.trycloudflare.com" };
    const tailnet = { kind: "tailnet" as const, url: URL_ };
    expect(mergeAddresses(tunnel.url, [tailnet, tunnel], [])).toEqual([tunnel, tailnet]);
    expect(mergeAddresses("https://yume.example.com", [tailnet], [])).toEqual([{ kind: null, url: "https://yume.example.com" }, tailnet]);
  });

  it("remembers the address of a tailnet that is off for the moment, not the one of an old tunnel", () => {
    const [first, second] = ["https://a.trycloudflare.com", "https://b.trycloudflare.com"].map((url) => ({ kind: "tunnel" as const, url }));
    const tailnet = { kind: "tailnet" as const, url: URL_ };
    expect(mergeAddresses(second!.url, [second!], [first!, tailnet])).toEqual([second, tailnet]);
    // The computer has another name on it.
    const renamed = { kind: "tailnet" as const, url: "https://studio.tail1.ts.net" };
    expect(mergeAddresses(second!.url, [renamed, second!], [tailnet, second!])).toEqual([second, renamed]);
    // In use, though the computer could not tell it in time.
    expect(mergeAddresses(URL_, [], [tailnet])).toEqual([tailnet]);
  });
});
