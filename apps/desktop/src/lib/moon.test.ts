import { describe, expect, it } from "vitest";
import { calendarDays, litPath, moonPhase, nextPhases, PRINCIPAL_PHASES, SYNODIC_MONTH } from "./moon.ts";

/** Minutes between a computed instant and the almanac's (USNO, UTC). */
const off = (at: Date, almanac: string) => Math.abs(at.getTime() - new Date(almanac).getTime()) / 60_000;

describe("principal phases", () => {
  // Published in UTC by the US Naval Observatory and timeanddate.
  const almanac: [string, (typeof PRINCIPAL_PHASES)[number]][] = [
    ["2024-01-25T17:54:00Z", "full"],
    ["2024-02-09T22:59:00Z", "new"],
    ["2026-12-24T01:28:00Z", "full"],
    ["2026-12-30T18:59:00Z", "lastQuarter"],
    ["2027-01-07T20:24:00Z", "new"],
    ["2027-01-15T20:34:00Z", "firstQuarter"],
    ["2027-01-22T12:17:00Z", "full"],
  ];

  for (const [official, phase] of almanac) {
    it(`lands on the almanac's instant near ${official.slice(0, 10)}`, () => {
      const event = nextPhases(new Date(Date.parse(official) - 2 * 86_400_000), 1)[0]!;
      expect(event.phase).toBe(phase);
      expect(off(event.at, official)).toBeLessThanOrEqual(2);
    });
  }

  it("lists the next phases soonest first, each principal phase once per lunation", () => {
    const from = new Date("2026-12-25T02:00:00Z");
    const upcoming = nextPhases(from, 4);
    expect(upcoming.map((e) => e.phase)).toEqual(["lastQuarter", "new", "firstQuarter", "full"]);
    for (let i = 0; i < upcoming.length; i++) {
      expect((upcoming[i]!.at.getTime() - from.getTime()) / 86_400_000).toBeGreaterThan(0);
      if (i > 0) expect(upcoming[i]!.at.getTime()).toBeGreaterThan(upcoming[i - 1]!.at.getTime());
    }
    expect(new Set(nextPhases(from, 8).map((e) => e.phase))).toEqual(new Set(PRINCIPAL_PHASES));
  });

  it("names the Moon as it is between them", () => {
    const at = (iso: string) => moonPhase(new Date(iso)).name;
    expect(at("2026-12-25T02:00:00Z")).toBe("full");
    expect(at("2026-12-27T02:00:00Z")).toBe("waningGibbous");
    expect(at("2026-12-30T20:00:00Z")).toBe("lastQuarter");
    expect(at("2027-01-03T12:00:00Z")).toBe("waningCrescent");
    expect(at("2027-01-07T21:00:00Z")).toBe("new");
    expect(at("2027-01-11T12:00:00Z")).toBe("waxingCrescent");
    expect(at("2027-01-15T21:00:00Z")).toBe("firstQuarter");
    expect(at("2027-01-19T12:00:00Z")).toBe("waxingGibbous");
  });
});

describe("moonPhase", () => {
  // The four phases of December 2026, from the USNO almanac.
  const events = nextPhases(new Date("2026-12-02T00:00:00Z"), 4);
  const at = (phase: string) => events.find((e) => e.phase === phase)!.at;

  it("is dark at new moon, half at the quarters and full at full moon", () => {
    const fresh = moonPhase(at("new"));
    expect(fresh.name).toBe("new");
    expect(fresh.illumination).toBeLessThan(0.001);
    expect(fresh.age).toBeLessThan(0.05);
    expect(fresh.waxing).toBe(true);

    const first = moonPhase(at("firstQuarter"));
    expect(first.illumination).toBeCloseTo(0.5, 3);
    expect(first.waxing).toBe(true);
    expect(first.name).toBe("firstQuarter");

    const full = moonPhase(at("full"));
    expect(full.illumination).toBeGreaterThan(0.999);
    expect(full.name).toBe("full");
    // Real days from the new moon to the full moon, here about 15, not half a mean lunation.
    const elapsed = (at("full").getTime() - at("new").getTime()) / 86_400_000;
    expect(full.age).toBeCloseTo(elapsed, 6);
    expect(full.age).toBeGreaterThan(SYNODIC_MONTH / 2 + 0.2);

    const last = moonPhase(at("lastQuarter"));
    expect(last.illumination).toBeCloseTo(0.5, 3);
    expect(last.waxing).toBe(false);
    expect(last.name).toBe("lastQuarter");
  });

  it("grows a little every day and wraps at the new moon", () => {
    let previous = moonPhase(new Date("2026-12-10T00:00:00Z")).fraction;
    for (let day = 11; day <= 22; day++) {
      const fraction = moonPhase(new Date(`2026-12-${day}T00:00:00Z`)).fraction;
      expect(fraction).toBeGreaterThan(previous);
      previous = fraction;
    }
    expect(moonPhase(new Date("2026-12-30T20:00:00Z")).fraction).toBeGreaterThan(0.75);
    expect(moonPhase(new Date("2027-01-07T21:00:00Z")).fraction).toBeLessThan(0.01);
  });

  it("announces the next principal phases, four of them", () => {
    const now = new Date("2026-12-25T02:00:00Z");
    const upcoming = moonPhase(now).upcoming;
    expect(upcoming.map((e) => e.phase)).toEqual(["lastQuarter", "new", "firstQuarter", "full"]);
    expect(upcoming[0]!.at.getTime()).toBeGreaterThan(now.getTime());
  });
});

describe("litPath", () => {
  it("draws the right half at first quarter and the left half at last quarter", () => {
    expect(litPath(0.25, 50)).toBe("M 0 -50 A 50 50 0 0 1 0 50 A 0.01 50 0 0 0 0 -50 Z");
    expect(litPath(0.75, 50)).toBe("M 0 -50 A 50 50 0 0 0 0 50 A 0.01 50 0 0 0 0 -50 Z");
  });

  it("draws the full disc at full moon and nothing at new moon", () => {
    expect(litPath(0.5, 50)).toBe("M 0 -50 A 50 50 0 0 0 0 50 A 50 50 0 0 0 0 -50 Z");
    expect(litPath(0, 50)).toBe("M 0 -50 A 50 50 0 0 1 0 50 A 50 50 0 0 0 0 -50 Z");
  });

  it("curves the terminator with the phase", () => {
    const terminator = (fraction: number) => litPath(fraction, 50).split(" A ")[2]!;
    const rx = 50 * Math.cos(Math.PI / 4);
    // Waxing crescent and waning gibbous bow to the right, waxing gibbous and waning crescent to the left.
    for (const [fraction, sweep] of [[0.125, 0], [0.375, 1], [0.625, 0], [0.875, 1]] as const) {
      const [ax, ay, , , flag, x, y] = terminator(fraction).split(" ");
      expect(Number(ax)).toBeCloseTo(rx, 6);
      expect(ay).toBe("50");
      expect(`${flag} ${x} ${y}`).toBe(`${sweep} 0 -50`);
    }
  });

  it("wraps around the lunation", () => {
    expect(litPath(-0.25, 50)).toBe(litPath(0.75, 50));
    expect(litPath(1.25, 50)).toBe(litPath(0.25, 50));
  });
});

describe("calendarDays", () => {
  const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

  it("calls an event twenty minutes after midnight tomorrow, not today", () => {
    const late = new Date(2026, 11, 29, 23, 50);
    const justAfterMidnight = new Date(2026, 11, 30, 0, 10);
    expect(calendarDays(late, justAfterMidnight)).toBe(1);
    expect(relative.format(calendarDays(late, justAfterMidnight), "day")).toBe("tomorrow");
  });

  it("counts local calendar days forward and back", () => {
    const late = new Date(2026, 11, 29, 23, 50);
    expect(calendarDays(late, new Date(2026, 11, 29, 23, 55))).toBe(0);
    expect(calendarDays(late, new Date(2027, 0, 7, 20, 30))).toBe(9);
    expect(calendarDays(new Date(2026, 11, 30, 23, 50), late)).toBe(-1);
  });
});
