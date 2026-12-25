import { describe, expect, it, vi } from "vitest";
import { answerCard, letterAnswers } from "./use-approval.ts";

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

describe("answerCard", () => {
  it("gives the card a letter sent alone, and leaves the rest to the agent", () => {
    vi.stubGlobal("window", new EventTarget());
    expect(answerCard("thr_1", "y")).toBe(false);
    window.addEventListener("yume:sent-letter", (e) => e.preventDefault());
    expect(answerCard("thr_1", " Y ")).toBe(true);
    expect(answerCard("thr_1", "n")).toBe(true);
    expect(answerCard("thr_1", "yes, but run the tests")).toBe(false);
    vi.unstubAllGlobals();
  });
});
