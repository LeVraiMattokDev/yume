import { describe, expect, it } from "vitest";
import { readStoredDraft, storedDraft, type PendingSend } from "./draft-storage.ts";

describe("Stored queue and rewind copies", () => {
  const file = { name: "asset.png", mime: "image/png", size: 2, dataBase64: "aGk=" };
  const staged = { text: "Earlier", files: [file], design: "poster" as const };

  it("saves all unconfirmed origins, design and later additions without any file bytes", () => {
    const sources = new Map([["message:first", false], ["queue:second", false]]);
    const saved = storedDraft({ text: "Later", files: [], design: "page" }, undefined, { sources, staged });
    expect(saved).toEqual({ text: "Earlier\n\nLater", design: "page", recovering: [...sources.keys()], hadFiles: true });
    expect(readStoredDraft(saved)).toEqual({
      draft: { text: "Earlier\n\nLater", files: [], design: "page" },
      recovery: { sources: new Map([["message:first", true], ["queue:second", true]]) },
    });
  });

  it("retains a warning when a preview has only files", () => {
    const sources = new Map([["queue:id", false]]);
    const saved = storedDraft(undefined, undefined, { sources, staged: { text: "", files: [file] } });
    expect(readStoredDraft(saved)?.recovery?.sources.get("queue:id")).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(file.dataBase64);
  });

  it.each([[], [0], [""], ["message:"], ["bad:id"], ["queue:x", null]])("ignores an invalid list of sources %j", (...recovering) => {
    expect(readStoredDraft({ text: "hello", recovering })).toBeUndefined();
  });
});

describe("Stored delivery proofs", () => {
  const draft = { text: "Check", files: [] };
  const a = { threadId: "a", requestId: "a".repeat(32) };
  const b = { threadId: "b", requestId: "b".repeat(32) };

  it("keeps a file-only receipt separate from a follow-up without storing its attachment", () => {
    const sent = { text: "", files: [{ name: "secret", mime: "text/plain", size: 2, dataBase64: "aGk=" }] };
    const saved = storedDraft(draft, { first: true, draft: sent, requestId: a.requestId });
    expect(saved).toEqual({ text: draft.text, requestId: a.requestId, length: 0, hadFiles: true });
    expect(readStoredDraft(saved)).toMatchObject({ draft, pending: { requestId: a.requestId, missingFiles: true, draft: { text: "", files: [] } } });
    if (!saved || typeof saved !== "object") throw new Error("Missing file receipt");
    expect(readStoredDraft({ ...saved, hadFiles: false })?.pending).toBeUndefined();
    expect(readStoredDraft({ ...saved, requestId: "bad", text: "" })).toBeUndefined();
  });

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
