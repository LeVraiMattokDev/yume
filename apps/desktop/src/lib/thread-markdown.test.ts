import { describe, expect, it } from "vitest";
import type { Message } from "@yume/protocol";
import { exportFileName, threadToMarkdown } from "./thread-markdown.ts";

const msg = (role: Message["role"], parts: Message["parts"]): Message => ({
  id: Math.random().toString(36),
  threadId: "t",
  turnId: null,
  role,
  parts,
  state: "complete",
  createdAt: 0,
  updatedAt: 0,
});

describe("thread export", () => {
  it("writes the title, then each message under its author", () => {
    const md = threadToMarkdown(
      "Fix the build",
      [
        msg("user", [{ kind: "text", text: "Why does it fail?" }, { kind: "attachment", name: "log.txt", mime: "text/plain", size: 3, path: "/x" }]),
        msg("assistant", [
          { kind: "reasoning", text: "hidden" },
          { kind: "tool", toolId: "1", name: "Bash", title: "Run · pnpm build", status: "error", output: "boom" },
          { kind: "tool", toolId: "2", name: "Read", title: "Read · package.json", status: "done" },
          { kind: "text", text: "The **config** is wrong." },
        ]),
      ],
      { user: "You", agent: "Claude Code" },
    );
    expect(md).toBe(
      [
        "# Fix the build",
        "## You",
        "Why does it fail?\n\n- Attached: log.txt",
        "## Claude Code",
        "- Run · pnpm build (failed)\n- Read · package.json\n\nThe **config** is wrong.",
      ].join("\n\n") + "\n",
    );
    expect(md).not.toContain("hidden");
    expect(md).not.toContain("boom");
  });

  it("fences user text that would read as Markdown", () => {
    const md = threadToMarkdown("T", [msg("user", [{ kind: "text", text: "# not a heading\nuse ```x```" }])], { user: "You", agent: "A" });
    expect(md).toContain("````text\n# not a heading\nuse ```x```\n````");
  });

  it("names the file after the title", () => {
    expect(exportFileName("Réparer le build: étape 2")).toBe("reparer-le-build-etape-2.md");
    expect(exportFileName("???")).toBe("thread.md");
  });
});
