import type { BakuState, Thread } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en.ts";
import { fr } from "../i18n/fr.ts";
import { addressOrSearch, askOf, BAKU_NAMES, freeName, interval, moment, moodOf, plainText, slotsOf, statusOf, toolTitle, triggerText } from "./baku.ts";

const state = (patch: Partial<BakuState> = {}): BakuState => ({ bakuId: "b1", browser: "on", holder: "baku", tabs: [], activeTab: null, dialog: null, shotAt: null, nextRunAt: null, said: null, ...patch });
const thread = (status: Thread["status"]) => ({ status }) as Thread;

describe("freeName", () => {
  it("skips the names already given, whatever their case", () => {
    const taken = BAKU_NAMES.slice(1).map((n) => n.toUpperCase());
    expect(freeName(taken)).toBe(BAKU_NAMES[0]);
  });
  it("counts once every name is taken", () => {
    expect(freeName(BAKU_NAMES)).toBe("Momo 2");
    expect(freeName([...BAKU_NAMES, "momo 2"])).toBe("Momo 3");
  });
});

describe("moodOf and statusOf", () => {
  const tabs = [{ id: "t1", title: "Shop", url: "https://www.shop.example/a" }];
  const now = (s: BakuState | undefined, status: Thread["status"], asking = false) => {
    const mood = moodOf(s, thread(status), asking);
    return [mood, statusOf(mood, s, en)];
  };
  it("puts what waits for the user first", () => {
    expect(now(state(), "running", true)).toEqual(["asking", "Needs you"]);
    expect(now(state({ holder: "user" }), "running")).toEqual(["watching", "You have the mouse"]);
    expect(now(state({ browser: "signin" }), "idle")).toEqual(["watching", "Browser open in a window"]);
  });
  it("names the site it works on, when it is on one", () => {
    expect(now(state({ tabs, activeTab: "t1" }), "running")).toEqual(["busy", "On shop.example"]);
    expect(now(state({ tabs: [{ id: "t1", title: "", url: "about:blank" }], activeTab: "t1" }), "running")).toEqual(["busy", "At work"]);
  });
  it("sleeps while its browser is closed", () => {
    expect(now(state({ browser: "off" }), "idle")).toEqual(["asleep", "Asleep"]);
    expect(now(undefined, "idle")).toEqual(["asleep", "Asleep"]);
    expect(now(state(), "idle")).toEqual(["awake", "Ready"]);
  });
});

it("plainText keeps the words of a reply", () => {
  expect(plainText("## Prices\n\n- **Moon** lantern: [39 €](https://a.example/x)\n1. `Red` one\n\n```\ncode\n```")).toBe("Prices • Moon lantern: 39 € 1. Red one code");
  expect(plainText("Three finds:\n\n```ui\n<table></table>\n```\n\nI would take the first.")).toBe("Three finds: I would take the first.");
});

it("slotsOf keeps room for the buttons, and the open one in sight", () => {
  const five = [1, 2, 3, 4, 5];
  expect(slotsOf(five, 6, -1)).toEqual(five);
  expect(slotsOf(five, 5, -1)).toEqual([1, 2, 3]);
  expect(slotsOf(five, 5, 1)).toEqual([1, 2, 3]);
  expect(slotsOf(five, 5, 4)).toEqual([1, 2, 5]);
  expect(slotsOf(five, 0, 0)).toEqual([]);
});

it("addressOrSearch searches what is not an address", () => {
  expect(addressOrSearch("shop.example/sale")).toBe("https://shop.example/sale");
  expect(addressOrSearch(" paper lanterns & co ")).toBe("https://duckduckgo.com/?q=paper%20lanterns%20%26%20co");
});

describe("askOf", () => {
  it("reads what a Baku asks, and leaves the other requests alone", () => {
    expect(askOf({ toolName: "baku:send@shop.example", title: "Send · Order · now", input: { kind: "send", site: "shop.example" } })).toMatchObject({ kind: "send", about: "Order · now", site: "shop.example" });
    expect(askOf({ toolName: "Bash", title: "Bash", input: { command: "ls" } })).toBeNull();
    expect(askOf({ toolName: "mcp__shop__order", title: "Order", input: { kind: "buy" } })).toBeNull();
  });
});

it("toolTitle translates the verb alone", () => {
  expect(toolTitle("Click · Sign in", fr)).toBe("Clic · Sign in");
  expect(toolTitle("Something else", fr)).toBe("Something else");
});

describe("routines in words", () => {
  it("counts in the largest whole unit", () => {
    expect(interval(120)).toEqual([2, "hour"]);
    expect(interval(90)).toEqual([90, "minute"]);
    expect(interval(1440)).toEqual([1, "day"]);
  });
  it("groups the days", () => {
    const daily = (days: number[] | null) => triggerText({ kind: "daily", time: "08:05", days }, fr, "fr");
    expect(daily(null)).toBe("Tous les jours à 08:05");
    expect(daily([5, 4, 3, 2, 1])).toBe("En semaine à 08:05");
    expect(daily([0, 3])).toBe("dim., mer. à 08:05");
  });
  it("names the page it watches", () => {
    expect(triggerText({ kind: "watch", url: "https://www.shop.example/moon", minutes: 60 }, en, "en")).toBe("When shop.example changes, every hour");
  });
  it("shortens a date as it comes closer", () => {
    const now = new Date(2026, 0, 5, 12).getTime();
    expect(moment(new Date(2026, 0, 5, 14, 30).getTime(), "fr", now)).toBe("14:30");
    expect(moment(new Date(2026, 0, 6, 14, 30).getTime(), "fr", now)).toBe("mar. 14:30");
    expect(moment(new Date(2026, 1, 6, 14, 30).getTime(), "fr", now)).toBe("6 févr. 14:30");
    expect(moment(new Date(2026, 0, 4, 9, 0).getTime(), "fr", now)).toBe("4 janv. 09:00");
  });
});
