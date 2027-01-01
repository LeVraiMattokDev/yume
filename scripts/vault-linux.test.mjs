import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { vaultDir } from "../gateway/store.mjs";

test("Linux vault directory follows XDG_DATA_HOME", { skip: process.platform === "win32" }, () => {
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = "/tmp/yume-xdg";
  try {
    assert.equal(vaultDir(), join("/tmp/yume-xdg", "yume-vault"));
  } finally {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
  }
});
