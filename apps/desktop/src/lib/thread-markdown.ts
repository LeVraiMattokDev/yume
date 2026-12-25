import type { Message } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";
import { toolTitle } from "./requests.ts";
import { stoppedReply } from "./streaming.ts";

/** Fence that never closes early: one backtick more than the longest run inside the text. */
function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(longest + 1);
}

/**
 * A thread as a Markdown document: the title, then each message under its author. Replies keep
 * their Markdown; tool calls become one line each ("- Run · pnpm test"), command output and
 * thinking are left out so the export reads like the conversation.
 */
export function threadToMarkdown(title: string, messages: Message[], agent: string, t: Messages): string {
  const blocks: string[] = [`# ${title}`];
  for (const m of messages) {
    if (m.role === "system") continue;
    const body: string[] = [];
    for (const p of m.parts) {
      if (p.kind === "text" && p.text.trim()) {
        if (m.role === "user") {
          const f = fence(p.text);
          body.push(/^\s*[#>*\-`|]/m.test(p.text) ? `${f}text\n${p.text}\n${f}` : p.text.trim());
        } else {
          // Left open, the code of a stopped reply would take in the rest of the document.
          const stopped = stoppedReply(p.text);
          body.push(stopped ? `${stopped.said}\n\n_${t.message.endings[stopped.ending] ?? stopped.ending}_`.trim() : p.text.trim());
        }
      } else if (p.kind === "attachment") body.push(`- ${t.thread.attached(p.name)}`);
      else if (p.kind === "tool") body.push(`- ${toolTitle(p.title, t)}${p.status === "error" ? ` (${t.notify.failed})` : ""}`);
      else if (p.kind === "approval") body.push(`- ${toolTitle(p.title, t)} (${p.status === "pending" ? t.notify.approval : t.message[p.status]})`);
    }
    if (!body.length) continue;
    blocks.push(`## ${m.role === "user" ? t.thread.you : agent}`, joinBody(body));
  }
  return blocks.join("\n\n") + "\n";
}

/** Consecutive one line items ("- ...") stay one list; other blocks are separated by a blank line. */
function joinBody(body: string[]): string {
  let out = "";
  body.forEach((b, i) => {
    if (i > 0) out += b.startsWith("- ") && body[i - 1]!.startsWith("- ") ? "\n" : "\n\n";
    out += b;
  });
  return out;
}

/** A title as a file name: its words in lowercase, joined by hyphens. */
export function slugOf(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
}

export const exportFileName = (title: string) => `${slugOf(title) || "thread"}.md`;
