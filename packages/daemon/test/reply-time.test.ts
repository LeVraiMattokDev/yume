import { expect, it } from "vitest";
import { waitDurations } from "../src/reply-time.ts";

it("subtracts overlapping tool and approval waits once and ignores unpaired events", () => {
  const event = (type: string, id: string, at: number, turnId = "one") => ({ type, id, at, turnId });
  const waits = waitDurations([
    event("tool.start", "open", 0),
    event("tool.start", "a", 100),
    event("approval.requested", "a", 150),
    event("tool.start", "b", 200),
    event("tool.start", "b", 220),
    event("tool.end", "a", 250),
    event("tool.end", "b", 300),
    event("approval.resolved", "a", 400),
    event("tool.end", "missing", 500),
    event("tool.start", "a", 600, "two"),
    event("tool.end", "a", 900, "two"),
  ]);
  expect([...waits]).toEqual([["one", 300], ["two", 300]]);
});
