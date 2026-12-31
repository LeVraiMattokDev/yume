import { describe, expect, it } from "vitest";
import { readStoredDraft, storedDraft, type PendingSend } from "./draft-storage.ts";

describe("Stored delivery proofs", () => {
  const draft = { text: "Check", files: [] };
  const a = { threadId: "a", requestId: "a".repeat(32) };
  const b = { threadId: "b", requestId: "b".repeat(32) };

  it("saves only destination IDs, never a reply that could be mistaken for a receipt on reload", () => {
    const result = { status: "started" as const, turnId: "turn", messageId: "message" };
    const sent: PendingSend = { draft, route: { recipients: [{ ...a, result }, b] } };
    const saved = storedDraft({ ...draft, text: "Check\n\nLater" }, sent);
    expect(saved).toMatchObject({ route: { recipients: [a, b] } });
    expect(JSON.stringify(saved)).not.toContain("turn");
    expect(readStoredDraft(saved)?.pending).toMatchObject({ draft, route: { recipients: [a, b] } });
  });

  it.each([
    [], [a, a], [a, { ...b, requestId: a.requestId }], [a, { ...b, threadId: "" }],
    [a, { ...b, requestId: "bad" }], [a, null],
  ].map((recipients) => ({ recipients })))("retains the text without using an invalid route %#", (route) => {
    expect(readStoredDraft({ text: "Check", length: 5, route })).toEqual({ draft });
  });

  it("keeps the previous turns of a mention without trusting a local reply", () => {
    const errand = { bakuId: "baku_1", turnIds: ["turn_1"] };
    const route = { recipients: [{ ...a, result: { status: "started" as const, turnId: "invalid", messageId: "invalid" } }], errand };
    const saved = storedDraft(draft, { draft, route });
    expect(readStoredDraft(saved)?.pending?.route).toEqual({ recipients: [a], errand });
  });

  it.each([{ turnIds: [] }, { bakuId: "baku_1", turnIds: [null] }])("ignores an invalid errand %#", (errand) => {
    expect(readStoredDraft({ text: draft.text, length: 5, route: { recipients: [a], errand } })).toEqual({ draft });
  });
});
