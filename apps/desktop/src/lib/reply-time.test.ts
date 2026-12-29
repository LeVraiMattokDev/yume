import { expect, it } from "vitest";
import { de } from "../i18n/de.ts";
import { en } from "../i18n/en.ts";
import { fr } from "../i18n/fr.ts";
import { replyAgent, workedLabel, workingLabel } from "./reply-time.ts";

it("distinguishes a live estimate from the full turn average", () => {
  expect(workingLabel("Codex", 32000, 60, fr, "fr")).toBe("Codex travaille depuis 32 s, environ 60 TPS");
  const message = { createdAt: 0, updatedAt: 35000, turnStats: { durationMs: 32000, averageTps: 54 } };
  expect(workedLabel("Codex", { ...message, turnStats: { ...message.turnStats, waitMs: 10000 } }, fr, "fr")).toContain("environ 54 TPS hors outils et validations");
  expect(workedLabel("Codex", message, fr, "fr")).toBe("Codex a travaillé 32 s, environ 54 TPS en moyenne");
});

it("keeps the duration alone when the rate is unavailable", () => {
  expect(workingLabel("Codex", 2000, null, en, "en")).toBe("Codex has been working for 2 s");
  expect(workedLabel("Codex", { createdAt: 0, updatedAt: 2000 }, en, "en")).toBe("Codex worked for 2 s");
});

it("uses the recorded agent after a switch and handles unknown agents", () => {
  const providers = [{ id: "codex", label: "Codex" }];
  expect(replyAgent("codex", "other", "Other", providers)).toBe("Codex");
  expect(replyAgent("removed", "other", "Other", providers)).toBe("removed");
  expect(replyAgent(undefined, "other", "Other", providers)).toBe("Other");
});

it("formats short replies, localized decimals and rates below display precision", () => {
  const reply = { createdAt: 0, updatedAt: 500 };
  expect(workedLabel("Codex", reply, en, "en")).toBeNull();
  expect(workedLabel("Codex", { ...reply, turnStats: { durationMs: 500, averageTps: 2 } }, en, "en")).toBe("Codex worked for < 1 s, about 2 TPS on average");
  expect(workingLabel("Codex", 2000, 2.5, fr, "fr")).toContain("2,5 TPS");
  expect(workedLabel("Codex", { ...reply, turnStats: { durationMs: 60000, averageTps: 1 / 60 } }, fr, "fr")).toContain("< 0,1 TPS");
});

it("only mentions exclusions for a measured wait and uses one qualifier", () => {
  const reply = { createdAt: 0, updatedAt: 2000, turnStats: { durationMs: 2000, apiMs: 1000, averageTps: 60 } };
  expect(workedLabel("Codex", reply, de, "de")).toContain("im Schnitt etwa 60 TPS");
  expect(workedLabel("Codex", reply, en, "en")).toContain("about 60 TPS on average");
  expect(workingLabel("Codex", 2000, 0.01, fr, "fr")).toBe("Codex travaille depuis 2 s, < 0,1 TPS");
  expect(workedLabel("Codex", { ...reply, turnStats: { ...reply.turnStats, averageTps: 0.01 } }, fr, "fr"))
    .toBe("Codex a travaillé 2 s, < 0,1 TPS en moyenne");
});
