import { setFetchedPrices, type ListedPrice } from "./pricing.ts";
import type { Store } from "./store.ts";

const FEED_URL = "https://models.dev/api.json";
const PROVIDERS = ["anthropic", "openai", "google", "mistral"];
const DAY = 86_400_000;
const SETTING = "prices.fetched";

interface SavedPrices {
  at: number;
  prices: ListedPrice[];
}

/**
 * Prices of models released after this version of Yume, from the public models.dev list.
 * Read once a day and kept in the database, so they also work offline. The request carries nothing
 * about the user. The built-in prices, checked on the official pages, always win.
 */
export class PriceFeed {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: Store,
    private readonly load: () => Promise<unknown> = fetchFeed,
  ) {}

  start() {
    const saved = this.saved();
    if (saved) setFetchedPrices(saved.prices);
    void this.refresh(Date.now(), saved);
    this.timer = setInterval(() => void this.refresh(), DAY / 4);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the list again when the saved one is a day old. A failure keeps the saved prices. */
  async refresh(now = Date.now(), saved = this.saved()): Promise<void> {
    if (saved && now - saved.at < DAY) return;
    try {
      const prices = parsePriceFeed(await this.load());
      if (!prices.length) return;
      this.store.setSetting(SETTING, { at: now, prices } satisfies SavedPrices);
      setFetchedPrices(prices);
    } catch (err) {
      console.warn("[yume] model prices not refreshed:", err instanceof Error ? err.message : err);
    }
  }

  private saved(): SavedPrices | null {
    return this.store.getSetting<SavedPrices>(SETTING) ?? null;
  }
}

async function fetchFeed(): Promise<unknown> {
  const res = await fetch(FEED_URL, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** USD per million tokens, as models.dev lists them. Models without an input and output price are left out. */
export function parsePriceFeed(raw: unknown): ListedPrice[] {
  const feed = (raw ?? {}) as Record<string, { models?: Record<string, { id?: unknown; cost?: Record<string, unknown> }> } | undefined>;
  const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  const out: ListedPrice[] = [];
  for (const provider of PROVIDERS) {
    for (const { id, cost } of Object.values(feed[provider]?.models ?? {})) {
      const input = price(cost?.input);
      const output = price(cost?.output);
      if (typeof id !== "string" || input === null || output === null) continue;
      out.push({ model: id, input, output, cacheRead: price(cost?.cache_read) ?? input, cacheWrite: price(cost?.cache_write) ?? input });
    }
  }
  return out;
}
