import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useDraft } from "./use-draft.ts";

const app = vi.hoisted(() => ({ computerId: "a" }));
vi.mock("../state/store.ts", () => ({
  useApp: (select: (state: typeof app) => unknown) => select(app),
}));

/** Reopening a tool mounts its form again. Capture the hook for each visit without a browser. */
function visit(computerId: string, key: string) {
  app.computerId = computerId;
  let draft!: ReturnType<typeof useDraft<string>>;
  function Form() {
    draft = useDraft(key, () => "");
    return null;
  }
  renderToStaticMarkup(createElement(Form));
  return draft;
}

describe("Unfinished forms", () => {
  it.each(["commit:shared", "followUp:shared", "shared:note", "shared:routine:new"])("keeps %s on its own computer", (key) => {
    visit("a", key)[1]("  First computer\n");
    const [other, write] = visit("b", key);
    expect(other).toBe("");
    write("Second computer");
    const [original, , forget] = visit("a", key);
    expect(original).toBe("  First computer\n");
    visit("b", key);
    forget();
    expect(visit("b", key)[0]).toBe("Second computer");
    expect(visit("a", key)[0]).toBe("");
  });

  it.each(["followUp:slow", "commit:slow"])("keeps later edits to %s while an earlier submit is in flight", async (key) => {
    visit("a", key)[1]("First message");
    const [submitted, change, forget] = visit("a", key);
    let accept!: () => void;
    const pending = new Promise<void>((resolve) => (accept = resolve)).then(forget);
    change(submitted + "\nSecond message");
    accept();
    const cleared = await pending;
    const [revised, , finish] = visit("a", key);
    expect(revised).toBe("First message\nSecond message");
    expect(cleared).toBe(false);
    expect(finish()).toBe(true);
    expect(visit("a", key)[0]).toBe("");
  });

  it("recognizes a replacement even if a reopened form contains the same words", () => {
    const key = "followUp:reopened";
    visit("a", key)[1]("Next");
    const [, , forgetOld] = visit("a", key);
    visit("a", key)[1]("Next");
    forgetOld();
    expect(visit("a", key)[0]).toBe("Next");
  });

  it("identifies each revision across remounts, independently of its text and computer", () => {
    const key = "followUp:identity";
    visit("a", key)[1]("Next");
    const first = visit("a", key)[3];
    expect(first.intent).toBeDefined();
    expect(visit("a", key)[3].intent).toBe(first.intent);
    visit("b", key)[1]("Next");
    expect(visit("b", key)[3].intent).not.toBe(first.intent);
    expect(first.current()).toBe(true);
    visit("a", key)[1]("Next");
    expect(visit("a", key)[3].intent).not.toBe(first.intent);
    expect(first.current()).toBe(false);
  });
});
