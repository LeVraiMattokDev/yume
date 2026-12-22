import type { Message, MessagePart, QueuedMessage } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { quoted, readErrand } from "./errand.ts";

const reply = (turnId: string, parts: MessagePart[], state: Message["state"] = "complete"): Message => ({ id: turnId, threadId: "t", turnId, role: "assistant", parts, state, createdAt: 0, updatedAt: 0 });
const text = (words: string): MessagePart => ({ kind: "text", text: words });
const tool = (title: string): MessagePart => ({ kind: "tool", toolId: title, name: "open", title, status: "done" });
const waiting = (turnId: string) => ({ turnId }) as QueuedMessage;
const errand = (...turnIds: string[]) => ({ bakuId: "b", turnIds });

describe("readErrand", () => {
  it("follows a message from the queue to its answer, whatever else the Baku was asked", () => {
    const other = reply("t0", [text("Something else")], "streaming");
    expect(readErrand(errand("t1"), [other], [waiting("t1")])).toMatchObject({ stage: "queued" });
    expect(readErrand(errand("t1"), [reply("t1", [text("I look."), tool("Open · shop.example")], "streaming")])).toMatchObject({ stage: "working", step: "Open · shop.example" });
    expect(readErrand(errand("t1"), [reply("t1", [text("I look."), tool("Open · shop.example"), text("39 €")]), other])).toEqual({ stage: "done", step: null, answer: "39 €" });
  });

  it("waits for the last question, and gives the answers of all of them", () => {
    const first = reply("t1", [text("One")]);
    expect(readErrand(errand("t1", "t2"), [first], [waiting("t2")])).toMatchObject({ stage: "queued" });
    expect(readErrand(errand("t1", "t2"), [first, reply("t2", [text("Two")])])?.answer).toBe("One\n\nTwo");
  });

  it("tells a failed one, a stopped one and one that is gone apart", () => {
    expect(readErrand(errand("t1"), [reply("t1", [], "error")])?.stage).toBe("failed");
    expect(readErrand(errand("t1"), [reply("t1", [tool("Read"), text("_Interrupted._")])])).toMatchObject({ stage: "done", answer: "" });
    expect(readErrand(errand("t1"), [reply("t1", [text("Half of it\n\n_Interrupted._")])])?.answer).toBe("Half of it");
    expect(readErrand(errand("t1"), [reply("t0", [text("Older")])])).toBeNull();
  });
});

it("quoted keeps the lines of an answer apart", () => {
  expect(quoted("Momo", "Three:\n\n- one")).toBe("Momo:\n> Three:\n>\n> - one\n\n");
});
