import { describe, expect, it } from "vitest";
import { slices } from "../src/slices.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (at: number | undefined) => new Date(at!).toISOString();
const lengths = (starts: number[]) => starts.slice(1).map((at, i) => (at - starts[i]!) / HOUR);

describe("slices of a period", () => {
  it("cuts days at the reader's midnight, not at the UTC one", () => {
    const now = Date.parse("2026-12-19T02:00:00Z");
    const newYork = slices("7d", "America/New_York", now, null);
    // Still the 18th there.
    expect(newYork.starts).toHaveLength(7);
    expect(iso(newYork.starts.at(-1))).toBe("2026-12-18T05:00:00.000Z");
    expect(iso(slices("7d", "Asia/Kolkata", now, null).starts.at(-1))).toBe("2026-12-18T18:30:00.000Z");
  });

  it("gives the days when the clocks change 23 and 25 hours", () => {
    // Paris: 29 March and 25 October 2026.
    const spring = slices("7d", "Europe/Paris", Date.parse("2026-03-31T10:00:00Z"), null).starts;
    expect(lengths(spring)).toEqual([24, 24, 24, 24, 23, 24]);
    const autumn = slices("7d", "Europe/Paris", Date.parse("2026-10-27T10:00:00Z"), null).starts;
    expect(lengths(autumn)).toEqual([24, 24, 24, 24, 25, 24]);
  });

  it("starts the day at its first instant where the clocks change at midnight", () => {
    // Santiago: 24:00 goes back to 23:00 on 4 April 2026, 0:00 jumps to 1:00 on 6 September.
    const back = slices("7d", "America/Santiago", Date.parse("2026-04-06T12:00:00Z"), null).starts;
    expect(iso(back.at(-2))).toBe("2026-04-05T04:00:00.000Z");
    const forward = slices("7d", "America/Santiago", Date.parse("2026-09-07T12:00:00Z"), null).starts;
    expect(iso(forward.at(-2))).toBe("2026-09-06T04:00:00.000Z");
    // Havana goes back from 1:00 to 0:00: midnight comes twice, the first one counts.
    const twice = slices("7d", "America/Havana", Date.parse("2026-11-02T12:00:00Z"), null).starts;
    expect(iso(twice.at(-2))).toBe("2026-11-01T04:00:00.000Z");
  });

  it("cuts the last 24 hours at the reader's full hours", () => {
    const now = Date.parse("2026-12-19T12:40:10.500Z");
    const { unit, starts } = slices("24h", "Asia/Kolkata", now, null);
    expect(unit).toBe("hour");
    expect(starts).toHaveLength(24);
    // 18:10 in India: the hour began at 12:30 UTC.
    expect(iso(starts.at(-1))).toBe("2026-12-19T12:30:00.000Z");
  });

  it("takes longer slices as the history grows", () => {
    const now = Date.parse("2026-12-19T12:00:00Z");
    const all = (first: number | null) => slices("all", "UTC", now, first);
    expect(all(null)).toMatchObject({ unit: "day", starts: { length: 7 } });
    expect(all(now - HOUR)).toMatchObject({ unit: "day", starts: { length: 7 } });
    expect(all(now - 40 * DAY)).toMatchObject({ unit: "day", starts: { length: 41 } });
    const weeks = all(now - 200 * DAY);
    expect(weeks.unit).toBe("week");
    expect(weeks.starts.every((at) => new Date(at).getUTCDay() === 1)).toBe(true);
    expect(weeks.starts[0]).toBeLessThanOrEqual(now - 200 * DAY);
    const months = all(now - 1000 * DAY);
    expect(months.unit).toBe("month");
    expect(iso(months.starts[0])).toBe("2024-03-01T00:00:00.000Z");
    expect(iso(months.starts.at(-1))).toBe("2026-12-01T00:00:00.000Z");
  });
});
