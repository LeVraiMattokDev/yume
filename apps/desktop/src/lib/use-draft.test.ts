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
});
