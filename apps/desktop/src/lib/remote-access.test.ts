import { describe, expect, it } from "vitest";
import { botEndpoint, maskToken, RECIPES } from "./remote-access.ts";

const recipe = (id: string) => RECIPES.find((r) => r.id === id)!;

describe("botEndpoint", () => {
  it("uses the local end of the SSH tunnel, even when a public address is announced", () => {
    expect(botEndpoint(recipe("ssh"), "https://yume.example.com/mcp", 7420, "box")).toEqual({ url: "http://127.0.0.1:7420/mcp", live: false });
    expect(botEndpoint(recipe("ssh"), null, 7421, "box")).toEqual({ url: "http://127.0.0.1:7421/mcp", live: false });
  });

  it("uses the announced public address for public recipes, the guide otherwise", () => {
    for (const id of ["tailscale", "cloudflare", "vps"]) {
      expect(botEndpoint(recipe(id), "https://yume.example.com/mcp", 7420, "box")).toEqual({ url: "https://yume.example.com/mcp", live: true });
    }
    expect(botEndpoint(recipe("tailscale"), null, 7420, "box")).toEqual({ url: "https://box.<tailnet>.ts.net/mcp", live: false });
    expect(botEndpoint(recipe("vps"), undefined, 7420, "box")).toEqual({ url: "https://yume.example.com/mcp", live: false });
  });
});

describe("maskToken", () => {
  it("hides short tokens entirely, without giving away their length", () => {
    for (const token of ["a", "secret", "8charsok", "twelve-chars", "fifteen-chars-x"]) {
      const masked = maskToken(token);
      expect(masked).toBe("•".repeat(12));
      for (const c of new Set(token)) expect(masked).not.toContain(c);
    }
  });

  it("shows only the last 3 characters of a long token", () => {
    const token = "Abcdefghijklmnopqrstuvwxyz0123456789_-XYZ12";
    expect(maskToken(token)).toBe(`${"•".repeat(12)}Z12`);
    expect(maskToken("0123456789abcdef")).toBe(`${"•".repeat(12)}def`);
  });

  it("shows nothing without a token", () => {
    expect(maskToken("")).toBe("");
  });
});
