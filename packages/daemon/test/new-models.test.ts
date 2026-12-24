import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findModel } from "@yume/protocol";
import { openDb } from "../src/db/index.ts";
import { parsePriceFeed, PriceFeed } from "../src/price-feed.ts";
import { priceOf, setFetchedPrices } from "../src/pricing.ts";
import { mergeAliases, newestOpus, readClaudeCatalog } from "../src/providers/claude-catalog.ts";
import { exactModels } from "../src/providers/registry.ts";
import { Store } from "../src/store.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "yume-models-"));
});
afterEach(() => {
  setFetchedPrices([]);
  rmSync(dir, { recursive: true, force: true });
});

describe("models of the Claude Code account", () => {
  const save = (name: string, content: unknown) => {
    const folder = join(dir, "cache", "model-catalog");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), typeof content === "string" ? content : JSON.stringify(content));
  };
  const catalog = (fetchedAt: number, models: unknown[]) => ({ version: 2, fetchedAt, catalog: { surface: "cc", config: { models } } });

  it("reads the catalog fetched last, whatever else is in the folder", () => {
    save("a-cc.json", catalog(1, [{ id: "claude-old-1", name: "Old 1" }]));
    save("b-cc.json", catalog(2, [
      { id: "claude-opus-7", name: "Opus 7", description: "For complex work", runtime: { effort_levels: ["high", "low"] } },
      { id: "claude-haiku-4-5-20251001", name: "Haiku 4.5", runtime: { effort_levels: [] } },
      { name: "No id" },
    ]));
    save("b-cc.badges.json", catalog(3, [{ id: "claude-opus-7" }]));
    save("c-cc.json", "{ half written");
    expect(readClaudeCatalog(dir)).toEqual([
      { id: "claude-opus-7", label: "Claude Opus 7", resolved: "claude-opus-7", hint: "For complex work", efforts: ["low", "high"] },
      { id: "claude-haiku-4-5-20251001", label: "Claude Haiku 4.5", resolved: "claude-haiku-4-5-20251001" },
    ]);
  });

  it("gives nothing without a catalog, or with one it does not understand", () => {
    expect(readClaudeCatalog(dir)).toEqual([]);
    save("a-cc.json", { fetchedAt: 1, catalog: { models: "changed" } });
    expect(readClaudeCatalog(dir)).toEqual([]);
  });

  it("starts new threads on the newest Opus of the account", () => {
    const newest = (...ids: string[]) => newestOpus(ids.map((id) => ({ id, label: id })));
    expect(newest("opus", "claude-opus-5-5", "claude-opus-5-6", "claude-mythos-6", "claude-opus-5")).toBe("claude-opus-5-6");
    expect(newest("claude-opus-5-9", "claude-opus-5-10", "claude-opus-4-1-20250805")).toBe("claude-opus-5-10");
    expect(newest("opus", "claude-sonnet-5-6")).toBeNull();
  });

  it("lists each model once and keeps threads that use an alias", () => {
    const aliases = [
      { id: "opus", label: "Claude Opus 5.5", resolved: "claude-opus-5-5" },
      { id: "sonnet", label: "Claude Sonnet 5.5", resolved: "claude-sonnet-5-5" },
    ];
    const exact = ["claude-opus-5-6", "claude-opus-5-5"].map((id) => ({ id, label: id, resolved: id }));
    const list = (resolved: Record<string, string>) => mergeAliases(exactModels([...aliases, ...exact], [], resolved));

    expect(list({}).map((m) => [m.id, m.alias])).toEqual([
      ["claude-opus-5-6", undefined],
      ["claude-opus-5-5", "opus"],
      ["sonnet", undefined],
    ]);
    // The CLI moved the alias on: threads on "opus" follow, the exact models keep their names.
    const moved = list({ opus: "claude-opus-5-6[1m]", "claude-opus-5-6": "claude-opus-5-5" });
    expect(findModel(moved, "opus")).toMatchObject({ id: "claude-opus-5-6", label: "claude-opus-5-6" });
    expect(mergeAliases(aliases)).toEqual(aliases);
  });
});

describe("prices of new models", () => {
  const feed = {
    anthropic: {
      models: {
        a: { id: "claude-opus-7", cost: { input: 3, output: 15, cache_read: 0.1, cache_write: 3.75 } },
        b: { id: "claude-opus-5-5", cost: { input: 99, output: 99 } },
        c: { id: "claude-free" },
      },
    },
    openai: { models: { d: { id: "gpt-9", cost: { input: 1, output: 2 } } } },
    mistral: { models: { f: { id: "mistral-6", cost: { input: 1, output: 2, cache_read: 0.1 } } } },
    elsewhere: { models: { e: { id: "other-1", cost: { input: 1, output: 2 } } } },
  };

  it("keeps the providers Yume prices, and models with a price", () => {
    expect(parsePriceFeed(feed).map((p) => p.model)).toEqual(["claude-opus-7", "claude-opus-5-5", "gpt-9", "mistral-6"]);
    expect(parsePriceFeed(null)).toEqual([]);
  });

  it("prices unknown models once a day, and never replaces a built-in price", async () => {
    const { sqlite, db } = openDb(join(dir, "test.sqlite"));
    try {
      let reads = 0;
      const prices = new PriceFeed(new Store(db), async () => (reads++, feed));
      expect(priceOf("claude-opus-7")).toBeNull();
      await prices.refresh(1000);
      await prices.refresh(2000);
      expect(reads).toBe(1);
      expect(priceOf("Claude Opus 7")).toEqual({ input: 3, output: 15, cacheRead: 0.1, cacheWrite: 3.75 });
      expect(priceOf("gpt-9")).toEqual({ input: 1, output: 2, cacheRead: 1, cacheWrite: 1 });
      expect(priceOf("claude-opus-5-5")?.input).toBe(4);
      await prices.refresh(1000 + 86_400_000);
      expect(reads).toBe(2);
    } finally {
      sqlite.close();
    }
  });
});
