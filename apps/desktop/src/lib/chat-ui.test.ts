import type { Message, QueuedMessage } from "@yume/protocol";
import { describe, expect, it } from "vitest";
import { answersTo, fenceClosed, withoutHalfFence } from "./chat-ui.ts";

describe("fenceClosed", () => {
  it("waits for the closing line", () => {
    expect(fenceClosed("```ui")).toBe(false);
    expect(fenceClosed("```ui\n<p>One</p>")).toBe(false);
    expect(fenceClosed("```ui\n<p>One</p>\n``")).toBe(false);
    expect(fenceClosed("```ui\n<p>One</p>\n```")).toBe(true);
    expect(fenceClosed("```ui\n<p>One</p>\n```  \n")).toBe(true);
  });

  it("wants as many marks as the opening line, of the same kind", () => {
    expect(fenceClosed("````ui\n```")).toBe(false);
    expect(fenceClosed("~~~ui\n```")).toBe(false);
    expect(fenceClosed("~~~ui\n<hr>\n~~~~")).toBe(true);
  });

  it("reads a block inside a quote or a list", () => {
    expect(fenceClosed("```ui\n> <hr>\n> ```")).toBe(true);
    expect(fenceClosed("```ui\n   <hr>\n   ```")).toBe(true);
  });
});

describe("withoutHalfFence", () => {
  it("hides a fence until its language is known", () => {
    for (const end of ["`", "``", "```", "```u", "```ui"]) expect(withoutHalfFence(`Here:\n\n${end}`), end).toBe("Here:\n\n");
    expect(withoutHalfFence("Here:\n\n```ui\n<p>")).toBe("Here:\n\n```ui\n<p>");
    expect(withoutHalfFence("```ts")).toBe("```ts");
    expect(withoutHalfFence("Call `run`")).toBe("Call `run`");
  });
});

describe("answersTo", () => {
  const say = (id: string, role: Message["role"], text: string, to?: string) =>
    ({ id, role, parts: [...(to ? [{ kind: "answer", to }] : []), { kind: "text", text }] }) as Message;
  const messages = [
    say("1", "user", "Hi"),
    say("2", "assistant", "```ui\n1\n```\n```ui\n2\n```"),
    say("3", "user", "Yes ", "2:0:0"),
    say("4", "assistant", "Done"),
    say("5", "user", "And something else"),
    say("6", "user", "No", "2:0:12"),
  ];

  it("takes what was sent with the interface, not what the user wrote since", () => {
    expect(answersTo("2:0:0", messages)).toEqual(["Yes"]);
    expect(answersTo("2:0:12", messages)).toEqual(["No"]);
  });

  it("takes what still waits to be sent with it", () => {
    const queue = [{ text: "Later", answerTo: "2:0:0" }, { text: "Something else" }] as QueuedMessage[];
    expect(answersTo("2:0:0", messages, queue)).toEqual(["Yes", "Later"]);
  });
});
