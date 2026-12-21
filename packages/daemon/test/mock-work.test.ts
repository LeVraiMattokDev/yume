import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyEdit, demoWork } from "../src/providers/mock-work.ts";
import type { TurnContext } from "../src/providers/types.ts";

describe("demo agent files", () => {
  const dir = mkdtempSync(join(tmpdir(), "yume-mock-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const turn = (cwd: string, more: Partial<TurnContext> = {}) => ({ cwd, prompt: "Format durations", model: "moon", effort: null, sessionId: null, ...more }) as TurnContext;

  it("never writes in a project folder, only in a worktree", () => {
    const project = join(dir, "project");
    mkdirSync(join(project, ".git"), { recursive: true });
    expect(demoWork(turn(project))).toBeNull();
    expect(demoWork(turn(dir))).toBeNull();
  });

  it("works its own way with each model, then notes what is asked next", () => {
    const worktree = join(dir, "worktree");
    mkdirSync(worktree);
    writeFileSync(join(worktree, ".git"), "gitdir: elsewhere\n");
    const paths = (more: Partial<TurnContext>) => demoWork(turn(worktree, more))!.edits.map((e) => e.path);
    expect(paths({ model: "moon" })).toEqual(["src/duration.ts", "test/duration.test.ts", "README.md"]);
    expect(paths({ model: "moon", effort: "low" })).toEqual(["src/duration.ts", "README.md"]);
    expect(paths({ model: "cloud" })).toEqual(["src/duration.ts"]);

    const next = (prompt: string) => demoWork(turn(worktree, { sessionId: "s", prompt }))!.edits[0]!;
    applyEdit(worktree, next("Add hours"));
    expect(next("And days")).toEqual({ path: "NOTES.md", before: "- Add hours\n", after: "- Add hours\n- And days\n" });
  });
});
