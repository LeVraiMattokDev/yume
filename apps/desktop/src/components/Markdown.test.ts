import { expect, it } from "vitest";
import { splitStreamingMarkdown } from "./Markdown.tsx";

const long = `${"word ".repeat(400)}\n\n`;

it("splits a long reply at its last blank line", () => {
  const text = `${long}The end`;
  const { settled, tail, offset } = splitStreamingMarkdown(text);
  expect(settled).toBe(long.trimEnd() + " ");
  expect(tail).toBe("The end");
  expect(text.slice(offset)).toBe(tail);
});

it("leaves code being written in one piece", () => {
  expect(splitStreamingMarkdown(`${long}\`\`\`ts\nconst a = 1;\n\nconst b`).tail).toBe("```ts\nconst a = 1;\n\nconst b");
});

it("keeps a reply with an interface whole, before and after it is closed", () => {
  for (const text of [`${long}\`\`\`ui\n<p>Hi</p>\n\n<p>`, `${long}\`\`\`ui\n<p>Hi</p>\n\`\`\`\n\nDone`]) {
    expect(splitStreamingMarkdown(text)).toEqual({ settled: "", tail: text, offset: 0 });
  }
});
