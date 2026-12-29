import { expect, it } from "vitest";
import { en } from "../i18n/en.ts";
import { fr } from "../i18n/fr.ts";
import { workedLabel, workingLabel } from "./reply-time.ts";

it("distinguishes a live estimate from the full turn average", () => {
  expect(workingLabel("Codex", 32000, 60, fr, "fr")).toBe("Codex travaille depuis 32 s, environ 60 TPS");
  const message = { createdAt: 0, updatedAt: 35000, turnStats: { durationMs: 32000, averageTps: 54 } };
  expect(workedLabel("Codex", message, fr, "fr")).toBe("Codex a travaillé 32 s, 54 TPS en moyenne");
});

it("keeps the duration alone when the rate is unavailable", () => {
  expect(workingLabel("Codex", 2000, null, en, "en")).toBe("Codex has been working for 2 s");
  expect(workedLabel("Codex", { createdAt: 0, updatedAt: 2000 }, en, "en")).toBe("Codex worked for 2 s");
});
