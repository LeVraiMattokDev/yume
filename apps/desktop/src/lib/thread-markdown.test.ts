import { describe, expect, it } from "vitest";
import type { Message } from "@yume/protocol";
import { en } from "../i18n/en.ts";
import { fr } from "../i18n/fr.ts";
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
      "Claude Code",
      en,
    );
    expect(md).toBe(
      [
        "# Fix the build",
        "## You",
        "Why does it fail?\n\n- Attached: log.txt",
        "## Claude Code",
        "- Run · pnpm build (Failed)\n- Read · package.json\n\nThe **config** is wrong.",
      ].join("\n\n") + "\n",
    );
    expect(md).not.toContain("hidden");
    expect(md).not.toContain("boom");
  });

  it("fences user text that would read as Markdown", () => {
    const md = threadToMarkdown("T", [msg("user", [{ kind: "text", text: "# not a heading\nuse ```x```" }])], "A", en);
    expect(md).toContain("````text\n# not a heading\nuse ```x```\n````");
  });

  it("speaks the reader's language", () => {
    const md = threadToMarkdown("T", [msg("assistant", [{ kind: "approval", requestId: "1", toolName: "Bash", title: "Run · pnpm build", status: "denied" }])], "Codex", fr);
    expect(md).toBe("# T\n\n## Codex\n\n- Commande · pnpm build (Refusé)\n");
  });

  it("closes the code of a stopped reply", () => {
    const md = threadToMarkdown("T", [msg("assistant", [{ kind: "text", text: "So:\n\n```ts\nconst a =\n\n_Interrupted._" }]), msg("user", [{ kind: "text", text: "Go on" }])], "Codex", fr);
    expect(md).toBe("# T\n\n## Codex\n\nSo:\n\n```ts\nconst a =\n```\n\n_Interrompu._\n\n## Vous\n\nGo on\n");
  });

  it("names the file after the title", () => {
    expect(exportFileName("Réparer le build: étape 2")).toBe("reparer-le-build-etape-2.md");
    expect(exportFileName("???")).toBe("thread.md");
  });
});
