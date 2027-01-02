import { describe, expect, it } from "vitest";
import { soFar, steeringNotice, stoppedReply } from "./streaming.ts";

/** Everything a reply shows on its way, one character after the other. */
const steps = (reply: string) => Array.from({ length: reply.length }, (_, i) => soFar(reply.slice(0, i + 1)));

describe("soFar", () => {
  it("hides a fence until its language is known", () => {
    for (const end of ["`", "``", "```", "```u", "```ui"]) expect(soFar(`Here:\n\n${end}`), end).toBe("Here:\n\n");
    expect(soFar("Here:\n\n```ui\n<p>")).toBe("Here:\n\n```ui\n<p>");
    expect(soFar("```ts")).toBe("```ts");
  });

  it("shows the end of a block of code as soon as it closes, and reads only what follows", () => {
    expect(soFar("```ui\n<p>\n``")).toBe("```ui\n<p>\n");
    const code = "```js\nconst v = `a **${b}`;\n```";
    for (const text of [code, `${code}\nDone.`]) expect(soFar(text)).toBe(text);
    expect(soFar(`${code}\nNow **this`)).toBe(`${code}\nNow **this**`);
  });

  it("only ends a block of code where Markdown does", () => {
    for (const text of ["~~~md\n> ~~~\n**a", "```md\n- ```\n**a", "> ```md\n> > ```\n> **a", "````md\n```\n**a"]) expect(soFar(text), text).toBe(text);
    expect(soFar("> ```js\n> a\n\nNow **this")).toBe("> ```js\n> a\n\nNow **this**");
    expect(soFar("```js\r\nconst x = **a")).toBe("```js\nconst x = **a");
  });

  it("reads code that holds the mark of code", () => {
    expect(soFar("Write ``a`b`` **here")).toBe("Write ``a`b`` **here**");
    expect(soFar("Write ``a`b")).toBe("Write ``a`b``");
  });

  it("stays quick on a long run of marks", () => {
    const start = performance.now();
    soFar(`A ${"`".repeat(100_000)}x`);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("never shows the marks of a bold word or of code", () => {
    for (const text of steps("A **bold word** and `some code`, (**both `at once`**).")) {
      expect(text.replace(/\*\*\S(.*?\S)?\*\*/g, "").replace(/`[^`]+`/g, ""), text).not.toMatch(/[*`]/);
    }
    expect(soFar("A **bold ")).toBe("A **bold**");
    expect(soFar("A **bold*")).toBe("A **bold**");
    expect(soFar("**both `at")).toBe("**both `at`**");
  });

  it("shows the name of a link until its address is complete", () => {
    expect(soFar("See [src/a.ts](C:/work/a")).toBe("See src/a.ts");
    expect(soFar("See [`a.ts`](a")).toBe("See `a.ts`");
    expect(soFar("See [a](a.ts)")).toBe("See [a](a.ts)");
    expect(soFar("[a](a.ts), ![b](b.p")).toBe("[a](a.ts), b");
  });

  it("waits for the text of an item to show its mark", () => {
    expect(soFar("1. one\n2")).toBe("1. one");
    expect(soFar("1. one\n2. ")).toBe("1. one");
    expect(soFar("The list:\n-")).toBe("The list:");
    expect(soFar("The list:\n- a")).toBe("The list:\n- a");
    expect(soFar("The list:\n\n1.")).toBe("The list:\n\n");
    expect(soFar("Above\n\n---\n\nB")).toBe("Above\n\n---\n\nB");
  });

  it("waits for the first two lines of a table", () => {
    expect(soFar("Costs:\n\n| a | b |\n|---|")).toBe("Costs:\n\n");
    expect(soFar("Costs:\n| a | b |")).toBe("Costs:");
    const table = "| a | b |\n|---|---|\n| 1";
    expect(soFar(table)).toBe(table);
    expect(soFar("So:\n|x| = 2\nN")).toBe("So:\n|x| = 2\nN");
  });

  it("leaves alone what is not a mark", () => {
    for (const text of ["2 * 3 = 6", "All of src/**/*.ts", "array[0", "Run `run` twice", "```ts\nconst a = `**", "```md\n- [a](b\n1", "- [ ] a task"]) {
      expect(soFar(text), text).toBe(text);
    }
  });

  it("ends as the reply is written", () => {
    const reply = "# Title\n\nA **bold** `word`, [a link](https://example.com).\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst a = 1;\n```\n\n1. One\n2. Two\n\nThe end.";
    expect(soFar(reply)).toBe(reply);
  });
});

describe("stoppedReply", () => {
  const said = (text: string) => stoppedReply(`${text}\n\n_Interrupted._`)?.said;

  it("sets the line of the daemon apart from what was said", () => {
    expect(stoppedReply("Half of it\n\n_Steered to a new message._")).toEqual({ said: "Half of it", ending: "Steered to a new message." });
    expect(stoppedReply("_Interrupted._")).toEqual({ said: "", ending: "Interrupted." });
    for (const text of ["All of it", "He was _Interrupted._", "The end.\n\n_Really._"]) expect(stoppedReply(text), text).toBeNull();
  });

  it("closes what the reply left open", () => {
    expect(said("1. **Read the")).toBe("1. **Read the**");
    expect(said("So:\n\n```ts\nconst a =")).toBe("So:\n\n```ts\nconst a =\n```");
    expect(said("- One:\n  ~~~~\n  a")).toBe("- One:\n  ~~~~\n  a\n  ~~~~");
    expect(said("- ```js\n  a")).toBe("- ```js\n  a\n  ```");
    expect(said("> ```js\n> a")).toBe("> ```js\n> a\n> ```");
    expect(said("```js\na\n```")).toBe("```js\na\n```");
  });
});

describe("standalone steering notices", () => {
  const text = { kind: "text" as const, text: "_Steered to a new message._" };
  const reply = { role: "assistant" as const, state: "complete" as const, parts: [text] };

  it("returns the translation key for a complete notice", () => {
    expect(steeringNotice(reply)).toBe("Steered to a new message.");
  });

  it("keeps user text, partial replies and other parts in their messages", () => {
    expect(steeringNotice({ ...reply, role: "user" })).toBeNull();
    expect(steeringNotice({ ...reply, state: "streaming" })).toBeNull();
    expect(steeringNotice({ ...reply, parts: [{ ...text, text: "Partial reply\n\n" + text.text }] })).toBeNull();
    expect(steeringNotice({ ...reply, parts: [{ ...text, text: "Earlier work" }, text] })).toBeNull();
  });
});
