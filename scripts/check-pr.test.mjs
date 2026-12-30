import assert from "node:assert/strict";
import test from "node:test";
import { validSubject } from "./check-pr.mjs";

test("accept scoped, unscoped and breaking subjects", () => {
  for (const subject of ["feat(daemon): queue messages", "docs: explain setup", "fix(ui)!: change API"]) {
    assert.ok(validSubject(subject), subject);
  }
});

test("reject bare titles and incomplete prefixes", () => {
  for (const subject of ["Show a poster", "Restore the workspace", "fix(): title", "feat:  ", "fix(ui):title", "oops: typo"]) {
    assert.ok(!validSubject(subject), subject);
  }
});
