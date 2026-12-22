import type { UsagePeriod, UsageReport } from "@yume/protocol";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Past this many days, then weeks, "all" takes the next unit: a chart stays readable and a report small. */
const MAX_SLICES = 100;
const DAYS: Record<Exclude<UsagePeriod, "24h" | "all">, number> = { "7d": 7, "30d": 30, "90d": 90 };

/**
 * Cuts a period into hours, days, weeks (from Monday) or months of a time zone, up to `now`.
 * Days follow the calendar of the zone, so the one where the clocks change lasts 23 or 25 hours.
 * `first`: oldest usage, where "all" starts (a week at least, so one day of use still has a scale).
 */
export function slices(period: UsagePeriod, timeZone: string, now: number, first: number | null): Pick<UsageReport, "unit" | "starts"> {
  const wall = wallClock(timeZone);
  if (period === "24h") {
    const hour = now - (wall(now) % HOUR);
    return { unit: "hour", starts: Array.from({ length: 24 }, (_, i) => hour - (23 - i) * HOUR) };
  }
  const midnight = (at: number) => wall(at) - (wall(at) % DAY);
  const today = midnight(now);
  if (period !== "all") return { unit: "day", starts: steps(today - (DAYS[period] - 1) * DAY, today, DAY).map((d) => startOfDay(d, wall)) };

  const from = Math.min(first === null ? today : midnight(first), today - 6 * DAY);
  const days = (today - from) / DAY + 1;
  if (days <= MAX_SLICES) return { unit: "day", starts: steps(from, today, DAY).map((d) => startOfDay(d, wall)) };
  if (days <= MAX_SLICES * 7) {
    // The epoch was a Thursday.
    const monday = from - ((from / DAY + 3) % 7) * DAY;
    return { unit: "week", starts: steps(monday, today, 7 * DAY).map((d) => startOfDay(d, wall)) };
  }
  const months: number[] = [];
  const start = new Date(from);
  for (let i = 0; ; i++) {
    const month = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1);
    if (month > today) return { unit: "month", starts: months };
    months.push(startOfDay(month, wall));
  }
}

function steps(from: number, to: number, by: number): number[] {
  return Array.from({ length: Math.floor((to - from) / by) + 1 }, (_, i) => from + i * by);
}

/** What the clocks of a zone show at an instant, written as a UTC timestamp. */
type WallClock = (at: number) => number;

function wallClock(timeZone: string): WallClock {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  return (at) => {
    const part = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, Number(p.value)])) as Record<string, number>;
    return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second, at % 1000);
  };
}

/**
 * First instant of a day given as its UTC midnight. The offsets of the day before and the day after
 * give the two candidates; where the clocks change at midnight, one of them still falls on the eve.
 */
function startOfDay(day: number, wall: WallClock): number {
  const candidates = [day - DAY, day + DAY].map((near) => day - (wall(near) - near));
  return Math.min(...candidates.filter((at) => wall(at) >= day));
}
