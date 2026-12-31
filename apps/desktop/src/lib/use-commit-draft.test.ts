import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GitFileChange } from "@yume/protocol";
import { describe, expect, it, vi } from "vitest";
import { useCommitDraft } from "./use-commit-draft.ts";

const app = vi.hoisted(() => ({ computerId: "a" }));
vi.mock("../state/store.ts", () => ({
  useApp: (select: (state: typeof app) => unknown) => select(app),
}));

const file = (path: string, oldPath?: string): GitFileChange => ({
  path, oldPath, status: oldPath ? "renamed" : "modified", staged: false, additions: 1, deletions: 0,
});
const files = [file("a.txt"), file("b.txt")];

/** Switching from Files back to Changes mounts a fresh panel. */
function visit(thread: string, branch: string | null = "main", computer = "a", changes = files) {
  app.computerId = computer;
  let draft!: ReturnType<typeof useCommitDraft>;
  function Panel() {
    draft = useCommitDraft(thread, branch, changes);
    return null;
  }
  renderToStaticMarkup(createElement(Panel));
  return draft;
}

describe("Commit drafts", () => {
  it("keeps checked files with the message across tool switches and fresh status reads", () => {
    visit("switch").toggle("b.txt");
    visit("switch").setMessage("  Only a  ");
    const restored = visit("switch");
    expect(restored.message).toBe("  Only a  ");
    expect(restored.picked).toEqual({ count: 1, paths: ["a.txt"] });
    expect(visit("switch", "main", "a", [file("a.txt")]).picked).toEqual({ count: 1 });
    const changed = visit("switch", "main", "a", [file("b.txt"), file("a.txt"), file("c.txt")]);
    expect(changed.picked).toEqual({ count: 2, paths: ["a.txt", "c.txt"] });
  });

  it("separates the same imported thread across computers, threads, branches and detached HEAD", () => {
    visit("shared").setMessage("Main");
    visit("shared").setAll(false);
    for (const other of [visit("shared", "main", "b"), visit("other"), visit("shared", "feature"), visit("shared", null)]) {
      expect(other.message).toBe("");
      expect(other.picked).toEqual({ count: 2 });
      other.setMessage("Elsewhere");
    }
    expect(visit("shared").message).toBe("Main");
    expect(visit("shared").picked).toEqual({ count: 0, paths: [] });
  });

  it("remembers a renamed exclusion until the user checks it again", () => {
    visit("rename").toggle("b.txt");
    const moved = () => visit("rename", "main", "a", [file("a.txt"), file("new.txt", "b.txt")]);
    expect(moved().picked).toEqual({ count: 1, paths: ["a.txt"] });
    moved().toggle("new.txt");
    expect(moved().picked).toEqual({ count: 2 });
  });

  it("only updates the visible files with the select-all checkbox", () => {
    visit("all").setAll(false);
    visit("all", "main", "a", [file("a.txt"), file("c.txt")]).setAll(true);
    expect(visit("all").picked).toEqual({ count: 1, paths: ["a.txt"] });
    visit("all").setAll(true);
    expect(visit("all").picked).toEqual({ count: 2 });
  });

  it("discards only the active branch and keeps text and paths together elsewhere", () => {
    visit("discard").toggle("a.txt");
    visit("discard").setMessage("First");
    visit("discard", "next").toggle("b.txt");
    visit("discard", "next").setMessage("Second");
    expect(visit("discard", "next").forget()).toBe(true);
    expect(visit("discard", "next").message).toBe("");
    expect(visit("discard", "next").picked).toEqual({ count: 2 });
    expect(visit("discard").message).toBe("First");
    expect(visit("discard").picked).toEqual({ count: 1, paths: ["b.txt"] });
  });

  it("resets the submitted or discarded draft without erasing a newer file choice", () => {
    visit("late").setMessage("First");
    const submitted = visit("late");
    visit("late").toggle("b.txt");
    expect(submitted.forget()).toBe(false);
    const newer = visit("late");
    expect(newer.message).toBe("First");
    expect(newer.picked).toEqual({ count: 1, paths: ["a.txt"] });
    expect(newer.forget()).toBe(true);
    expect(visit("late").message).toBe("");
    expect(visit("late").picked).toEqual({ count: 2 });
  });
});
