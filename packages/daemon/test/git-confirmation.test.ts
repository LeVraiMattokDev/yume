import { describe, expect, it } from "vitest";
import { rpcParamSchemas } from "@yume/protocol";

describe("Git confirmation parameters", () => {
  const threadId = "thr_t";
  const expectedRevision = "a".repeat(64);

  it.each([
    ["git.discard", { threadId, path: "notes.md" }],
    ["git.discardAll", { threadId }],
    ["git.commit", { threadId, message: "Keep these edits", paths: ["notes.md"] }],
  ] as const)("accepts a reviewed revision for %s and keeps older clients working", (method, input) => {
    const schema = rpcParamSchemas[method];
    expect(schema.parse(input)).toEqual(input);
    expect(schema.parse({ ...input, expectedRevision })).toMatchObject({ expectedRevision });
    expect(schema.safeParse({ ...input, expectedRevision: "not a revision" }).success).toBe(false);
  });

  it.each([40, 64])("checks both full commit IDs together (%i digits)", (digits) => {
    const expected = { head: "b".repeat(digits), baseHead: "c".repeat(digits) };
    const merge = rpcParamSchemas["git.merge"];
    expect(merge.parse({ threadId })).toEqual({ threadId });
    expect(merge.parse({ threadId, expected })).toEqual({ threadId, expected });
    expect(merge.safeParse({ threadId, expected: { head: expected.head } }).success).toBe(false);
    expect(merge.safeParse({ threadId, expected: { ...expected, head: "HEAD" } }).success).toBe(false);
    const pr = rpcParamSchemas["git.pullRequest"];
    expect(pr.parse({ threadId, expectedHead: expected.head })).toMatchObject({ expectedHead: expected.head });
    expect(pr.safeParse({ threadId, expectedHead: "main" }).success).toBe(false);
  });
});
