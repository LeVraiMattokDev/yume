/**
 * The Moon over Yume: Meeus' "Astronomical Algorithms" (ch. 48 and 49), computed locally.
 * Principal phases land within a minute of the almanac, and the lit share works at any
 * instant, with no table and no network.
 */

export const SYNODIC_MONTH = 29.530588853;

/** Julian Ephemeris Day of the mean new moon of 2000-01-06 14:20 TT, the origin of Meeus' k. */
const EPOCH = 2451550.09765;
/** Julian Day of 1970-01-01 00:00 UTC. */
const UNIX_EPOCH = 2440587.5;
const DAY_MS = 86_400_000;

export type PrincipalPhase = "new" | "firstQuarter" | "full" | "lastQuarter";
export type PhaseName = "new" | "waxingCrescent" | "firstQuarter" | "waxingGibbous" | "full" | "waningGibbous" | "lastQuarter" | "waningCrescent";

/** A principal phase and the instant it happens. */
export type PhaseEvent = { phase: PrincipalPhase; at: Date };

export type MoonPhase = {
  name: PhaseName;
  /** 0 at new moon, 0.25 at first quarter, 0.5 at full moon, 0.75 at last quarter. */
  fraction: number;
  /** Share of the disc lit, from 0 to 1. */
  illumination: number;
  /** Days since the new moon, from 0 to 29.53. */
  age: number;
  waxing: boolean;
  /** The next principal phases, soonest first. */
  upcoming: PhaseEvent[];
};

export const PRINCIPAL_PHASES: readonly PrincipalPhase[] = ["new", "firstQuarter", "full", "lastQuarter"];

/** Where a principal phase sits in the lunation: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
export function principalFraction(phase: PrincipalPhase): number {
  return PRINCIPAL_PHASES.indexOf(phase) / 4;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const sin = (deg: number) => Math.sin(rad(deg));
const cos = (deg: number) => Math.cos(rad(deg));

/** JDE of one principal phase: `lunation` counts new moons from January 2000. */
function jde(lunation: number, phase: PrincipalPhase): number {
  const offset = PRINCIPAL_PHASES.indexOf(phase) / 4;
  const k = lunation + offset;
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const E2 = E * E;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4;
  const Om = 124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3;

  let correction: number;
  if (phase === "new" || phase === "full") {
    const nm = phase === "new";
    correction =
      (nm ? -0.4072 : -0.40614) * sin(Mp) +
      (nm ? 0.17241 : 0.17302) * E * sin(M) +
      (nm ? 0.01608 : 0.01614) * sin(2 * Mp) +
      (nm ? 0.01039 : 0.01043) * sin(2 * F) +
      (nm ? 0.00739 : 0.00734) * E * sin(Mp - M) -
      (nm ? 0.00514 : 0.00515) * E * sin(Mp + M) +
      (nm ? 0.00208 : 0.00209) * E2 * sin(2 * M) -
      0.00111 * sin(Mp - 2 * F) -
      0.00057 * sin(Mp + 2 * F) +
      0.00056 * E * sin(2 * Mp + M) -
      0.00042 * sin(3 * Mp) +
      0.00042 * E * sin(M + 2 * F) +
      0.00038 * E * sin(M - 2 * F) -
      0.00024 * E * sin(2 * Mp - M) -
      0.00017 * sin(Om) -
      0.00007 * sin(Mp + 2 * M) +
      0.00004 * sin(2 * Mp - 2 * F) +
      0.00004 * sin(3 * M) +
      0.00003 * sin(Mp + M - 2 * F) +
      0.00003 * sin(2 * Mp + 2 * F) -
      0.00003 * sin(Mp + M + 2 * F) +
      0.00003 * sin(Mp - M + 2 * F) -
      0.00002 * sin(Mp - M - 2 * F) -
      0.00002 * sin(3 * Mp + M) +
      0.00002 * sin(4 * Mp);
  } else {
    correction =
      -0.62801 * sin(Mp) +
      0.17172 * E * sin(M) -
      0.01183 * E * sin(Mp + M) +
      0.00862 * sin(2 * Mp) +
      0.00804 * sin(2 * F) +
      0.00454 * E * sin(Mp - M) +
      0.00204 * E2 * sin(2 * M) -
      0.0018 * sin(Mp - 2 * F) -
      0.0007 * sin(Mp + 2 * F) -
      0.0004 * sin(3 * Mp) -
      0.00034 * E * sin(2 * Mp - M) +
      0.00032 * E * sin(M + 2 * F) +
      0.00032 * E * sin(M - 2 * F) -
      0.00028 * E2 * sin(Mp + 2 * M) +
      0.00027 * E * sin(2 * Mp + M) -
      0.00017 * sin(Om) -
      0.00005 * sin(Mp - M - 2 * F) +
      0.00004 * sin(2 * Mp + 2 * F) -
      0.00004 * sin(Mp + M + 2 * F) +
      0.00004 * sin(Mp - 2 * M) +
      0.00003 * sin(Mp + M - 2 * F) +
      0.00003 * sin(3 * M) +
      0.00002 * sin(2 * Mp - 2 * F) +
      0.00002 * sin(Mp - M + 2 * F) -
      0.00002 * sin(3 * Mp + M);
    const W = 0.00306 - 0.00038 * E * cos(M) + 0.00026 * cos(Mp) - 0.00002 * cos(Mp - M) + 0.00002 * cos(Mp + M) + 0.00002 * cos(2 * F);
    correction += phase === "firstQuarter" ? W : -W;
  }

  return EPOCH + 29.530588853 * k + 0.0001337 * T2 - 0.00000015 * T3 + 0.00000000073 * T4 + correction;
}

/** TT minus UT, in seconds: Espenak and Meeus' polynomial for 2005 to 2050. */
function deltaT(year: number): number {
  const t = year - 2000;
  return 62.92 + 0.32217 * t + 0.005589 * t * t;
}

function phaseInstant(lunation: number, phase: PrincipalPhase): Date {
  const jdeMs = (jde(lunation, phase) - UNIX_EPOCH) * DAY_MS;
  // Meeus gives dynamical time; the almanac publishes UTC.
  return new Date(jdeMs - deltaT(new Date(jdeMs).getUTCFullYear()) * 1000);
}

/** The next `count` principal phases after `at`, soonest first. */
export function nextPhases(at: Date, count = 4): PhaseEvent[] {
  const jd = at.getTime() / DAY_MS + UNIX_EPOCH;
  const base = Math.floor((jd - EPOCH) / SYNODIC_MONTH) - 1;
  const events: PhaseEvent[] = [];
  for (let lunation = base; lunation <= base + count + 1; lunation++) {
    for (const phase of PRINCIPAL_PHASES) events.push({ phase, at: phaseInstant(lunation, phase) });
  }
  return events
    .filter((e) => e.at.getTime() > at.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, count);
}

const NAMES: readonly PhaseName[] = ["new", "waxingCrescent", "firstQuarter", "waxingGibbous", "full", "waningGibbous", "lastQuarter", "waningCrescent"];

/**
 * The Moon at `at`: its name, lit share, age and what comes next.
 * Between two principal phases, the fraction runs evenly from one to the other, so the disc is
 * exactly dark at new moon, half at both quarters and full at full moon.
 */
export function moonPhase(at: Date): MoonPhase {
  const ms = at.getTime();
  const jd = ms / DAY_MS + UNIX_EPOCH;
  const base = Math.floor((jd - EPOCH) / SYNODIC_MONTH);
  const events: PhaseEvent[] = [];
  for (let lunation = base - 1; lunation <= base + 2; lunation++) {
    for (const phase of PRINCIPAL_PHASES) events.push({ phase, at: phaseInstant(lunation, phase) });
  }
  events.sort((a, b) => a.at.getTime() - b.at.getTime());
  const nextAt = events.findIndex((e) => e.at.getTime() > ms);
  const prev = events[Math.max(0, nextAt - 1)]!;
  const next = events[Math.min(events.length - 1, Math.max(0, nextAt))]!;
  const span = next.at.getTime() - prev.at.getTime();
  const ratio = span > 0 ? Math.min(1, Math.max(0, (ms - prev.at.getTime()) / span)) : 0;
  const from = principalFraction(prev.phase);
  let to = principalFraction(next.phase);
  if (to <= from) to += 1;
  const fraction = ((((from + (to - from) * ratio) % 1) + 1) % 1);
  // Eight equal sectors centered on the four principal phases.
  const sector = Math.floor((fraction + 1 / 16) % 1 * NAMES.length) % 8;
  // Real lunations vary in length: count the days since the last new moon, not a mean share of the month.
  const lastNew = events.filter((e) => e.phase === "new" && e.at.getTime() <= ms).pop();
  return {
    name: NAMES[sector]!,
    fraction,
    illumination: (1 - cos(fraction * 360)) / 2,
    age: lastNew ? (ms - lastNew.at.getTime()) / DAY_MS : 0,
    waxing: fraction < 0.5,
    upcoming: events.filter((e) => e.at.getTime() > ms).slice(0, 4),
  };
}

/**
 * Whole calendar days from the local day of `from` to the local day of `to`: 0 for today, 1 for
 * tomorrow, so 23:50 to 00:10 the next morning counts as tomorrow, not as today.
 */
export function calendarDays(from: Date, to: Date): number {
  const a = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const b = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}

/**
 * SVG path of the lit part of the disc, centered on (0, 0), seen from the northern hemisphere:
 * waxing lit on the right, waning on the left. Works at every phase, new moon included (empty area).
 */
export function litPath(fraction: number, radius: number): string {
  const f = ((fraction % 1) + 1) % 1;
  const waxing = f < 0.5;
  const c = Math.cos(f * 2 * Math.PI);
  // The terminator is an ellipse through the poles; a hair wide at the quarters so the arc never degenerates.
  const x = Math.max(0.01, radius * Math.abs(c));
  const limb = waxing ? 1 : 0;
  const terminator = waxing === (c >= 0) ? 0 : 1;
  // The outer edge is the limb (both radii = radius); the terminator is half an ellipse, wide as the
  // terminator and tall as the disc.
  return `M 0 ${-radius} A ${radius} ${radius} 0 0 ${limb} 0 ${radius} A ${x} ${radius} 0 0 ${terminator} 0 ${-radius} Z`;
}
