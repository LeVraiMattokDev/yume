import { describe, expect, it } from "vitest";
import { letterAnswers } from "./use-approval.ts";

describe("letterAnswers", () => {
  it("takes a letter on a card that was there to read", () => {
    expect(letterAnswers(5000, 1000, -Infinity)).toBe(true);
    expect(letterAnswers(5000, 1000, 3500)).toBe(true);
  });

  it("ignores a letter as the card comes, or in the middle of a word", () => {
    expect(letterAnswers(1003, 1000, -Infinity)).toBe(false);
    expect(letterAnswers(5000, 1000, 4850)).toBe(false);
  });
});
