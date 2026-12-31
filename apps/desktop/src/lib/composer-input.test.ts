import { describe, expect, it } from "vitest";
import type { Message } from "@yume/protocol";
import { appendQuote, insertMention, insertPrompt, insertRecipient, matchCommands, matchEntries, matchPrompts, mentionQuery, promptQuery, recipientOf, slashQuery, splitMention } from "./composer-input.ts";
import { promptsOf, stepHistory } from "./prompt-history.ts";

describe("quoting selected output", () => {
  it("quotes every line once on Windows and keeps the indentation", () => {
    expect(appendQuote("", "\r\n    code\r\n\r\nnext\r\n")).toBe(">     code\n>\n> next\n\n");
  });

  it("preserves Markdown breaks in the draft and leaves the cursor below the new quote", () => {
    expect(appendQuote("a  ", "b")).toBe("a  \n\n> b\n\n");
    expect(appendQuote("a\n", "b")).toBe("a\n\n> b\n\n");
    expect(appendQuote("a\n\n", "b")).toBe("a\n\n> b\n\n");
    expect(appendQuote("keep", "  \r\n ")).toBe("keep");
  });
});

describe("slash commands", () => {
  it("reads the command at the start of the field", () => {
    expect(slashQuery("/", 1)).toBe("");
    expect(slashQuery("/mo", 3)).toBe("mo");
    expect(slashQuery("/mo", 2)).toBe("m");
  });

  it("ignores a slash elsewhere or once a space follows", () => {
    expect(slashQuery("fix /tmp", 8)).toBeNull();
    expect(slashQuery("/model x", 8)).toBeNull();
    expect(slashQuery("", 0)).toBeNull();
    expect(slashQuery("/x", 0)).toBeNull();
  });

  it("matches names starting with the query first", () => {
    const list = [
      { id: "a", name: "clear-draft", hint: "" },
      { id: "b", name: "model", hint: "" },
      { id: "c", name: "mode", hint: "" },
    ];
    expect(matchCommands(list, "mod").map((c) => c.id)).toEqual(["b", "c"]);
    expect(matchCommands(list, "mode").map((c) => c.id)).toEqual(["c", "b"]);
    expect(matchCommands(list, "draft").map((c) => c.id)).toEqual(["a"]);
    expect(matchCommands(list, "").length).toBe(3);
  });
});

describe("saved prompts", () => {
  const list = [{ name: "Résumé du jour" }, { name: "Code review" }, { name: "Revue de code" }, { name: "100% testé" }];
  const names = (query: string) => matchPrompts(list, query).map((p) => p.name);

  it("reads a name of several words, on the first line only", () => {
    expect(promptQuery("/revue de", 9)).toBe("revue de");
    expect(promptQuery("/", 1)).toBe("");
    expect(promptQuery("/revue\nde", 9)).toBeNull();
    expect(promptQuery("fix /revue", 10)).toBeNull();
    expect(promptQuery("/revue", 0)).toBeNull();
  });

  it("matches without case or accents, names starting with the query first", () => {
    expect(names("re")).toEqual(["Résumé du jour", "Revue de code", "Code review"]);
    expect(names("CODE")).toEqual(["Code review", "Revue de code"]);
    expect(names("%")).toEqual(["100% testé"]);
    expect(names("")).toHaveLength(4);
  });

  it("lets a message to the agent through once a space no longer fits a name", () => {
    expect(names("revue d")).toEqual(["Revue de code"]);
    expect(names("review this")).toEqual([]);
    expect(names(" ")).toEqual([]);
  });

  it("replaces the query and keeps what follows", () => {
    expect(insertPrompt("/rev", 4, "Relis la branche.")).toEqual({ text: "Relis la branche.", caret: 17 });
    expect(insertPrompt("/corrige le login", 1, "Relis.")).toEqual({ text: "Relis. corrige le login", caret: 6 });
    expect(insertPrompt("/rev\nsuite", 4, "Relis.")).toEqual({ text: "Relis.\nsuite", caret: 6 });
  });
});

describe("file mentions", () => {
  it("finds the @ being typed", () => {
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("look at @src/ap", 15)).toEqual({ start: 8, query: "src/ap" });
  });

  it("skips e-mails and finished mentions", () => {
    expect(mentionQuery("me@host", 7)).toBeNull();
    expect(mentionQuery("@src/a.ts done", 14)).toBeNull();
    expect(mentionQuery("no mention", 10)).toBeNull();
  });

  it("splits folder and partial name", () => {
    expect(splitMention("")).toEqual({ dir: "", partial: "" });
    expect(splitMention("app")).toEqual({ dir: "", partial: "app" });
    expect(splitMention("src/lib/fo")).toEqual({ dir: "src/lib", partial: "fo" });
    expect(splitMention("src\\")).toEqual({ dir: "src", partial: "" });
  });

  it("ranks prefix matches first and hides dot files unless asked", () => {
    const entries = [{ name: ".env" }, { name: "app.css" }, { name: "App.tsx" }, { name: "my-app.ts" }, { name: "main.ts" }];
    expect(matchEntries(entries, "app").map((e) => e.name)).toEqual(["app.css", "App.tsx", "my-app.ts"]);
    expect(matchEntries(entries, "").map((e) => e.name)).toEqual(["app.css", "App.tsx", "my-app.ts", "main.ts"]);
    expect(matchEntries(entries, ".e").map((e) => e.name)).toEqual([".env"]);
  });

  it("inserts a file with a space and keeps a folder open", () => {
    const m = { start: 4, query: "sr" };
    expect(insertMention("see @sr", m, 7, "src", true)).toEqual({ text: "see @src/", caret: 9 });
    expect(insertMention("see @src/a now", { start: 4, query: "src/a" }, 10, "src/app.ts", false)).toEqual({ text: "see @src/app.ts now", caret: 16 });
    expect(insertMention("@my", { start: 0, query: "my" }, 3, "my file.md", false).text).toBe('@"my file.md" ');
  });
});

describe("a message for a Baku", () => {
  const bakus = [{ name: "Momo" }, { name: "Momo 2" }, { name: "Zoé" }];
  const to = (text: string) => {
    const found = recipientOf(text, bakus);
    return found && [found.baku.name, found.rest];
  };

  it("reads the name at the very start, whatever its case and accents", () => {
    expect(to("@Momo find the opening hours")).toEqual(["Momo", "find the opening hours"]);
    expect(to("@zoe, look at this\nand that ")).toEqual(["Zoé", "look at this\nand that"]);
    expect(to("@Momo")).toEqual(["Momo", ""]);
    expect(to("@momo 2 hello")).toEqual(["Momo 2", "hello"]);
  });

  it("leaves files and longer words alone", () => {
    for (const text of ["ask @Momo", "@momo.ts", "@momo/src", "@Momos", "@", "Momo hi"]) expect(to(text)).toBeNull();
  });

  it("puts the chosen name before what was already typed", () => {
    expect(insertRecipient("@mo", 3, "Momo")).toEqual({ text: "@Momo ", caret: 6 });
    expect(insertRecipient("@mo find it", 3, "Momo")).toEqual({ text: "@Momo find it", caret: 6 });
  });
});

describe("prompt history", () => {
  const msg = (role: Message["role"], text: string): Message => ({
    id: text,
    threadId: "t",
    turnId: null,
    role,
    parts: [{ kind: "text", text }],
    state: "complete",
    createdAt: 0,
    updatedAt: 0,
  });

  it("keeps the user's prompts in order, once each in a row", () => {
    expect(promptsOf([msg("user", "one"), msg("assistant", "ok"), msg("user", "two"), msg("user", "two")])).toEqual(["one", "two"]);
    expect(promptsOf(undefined)).toEqual([]);
  });

  it("steps like a shell", () => {
    const h = ["one", "two", "three"];
    expect(stepHistory(h, null, "up")).toBe(2);
    expect(stepHistory(h, 2, "up")).toBe(1);
    expect(stepHistory(h, 0, "up")).toBe(0);
    expect(stepHistory(h, 1, "down")).toBe(2);
    expect(stepHistory(h, 2, "down")).toBeNull();
    expect(stepHistory(h, null, "down")).toBeNull();
    expect(stepHistory([], null, "up")).toBeNull();
  });
});
