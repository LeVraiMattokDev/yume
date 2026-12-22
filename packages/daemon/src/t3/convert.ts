import type { Message, MessagePart } from "@yume/protocol";
import { contentToText, truncate } from "../providers/cli-provider.ts";
import { classifyTool, unifiedDiff } from "../providers/tools.ts";
import type { Json } from "./read.ts";

export interface ConvertedMessage {
  role: Message["role"];
  parts: MessagePart[];
  /** Counts the user's messages: each one starts a turn. */
  turn: number;
  createdAt: number;
  updatedAt: number;
}

/** Copies a file T3 Code kept with a message; null when it is gone. */
export type TakeFile = (attachment: Json) => Extract<MessagePart, { kind: "attachment" }> | null;

/** The messages of a thread from T3 Code's items: what the agent did between two of the user's messages is one reply. */
export function convertItems(items: Json[], takeFile: TakeFile): ConvertedMessage[] {
  const messages: ConvertedMessage[] = [];
  let turn = 0;
  let clock = 0;
  for (const item of items) {
    const parts = partsOf(item, takeFile);
    if (!parts.length) continue;
    const role = item.type === "user_message" ? "user" : "assistant";
    if (role === "user") turn++;
    // Dates keep the order of the items: Yume sorts the messages by them.
    clock = Math.max(clock, Date.parse(item.startedAt ?? item.updatedAt) || 0);
    const end = Math.max(clock, Date.parse(item.completedAt) || 0);
    const last = messages.at(-1);
    if (role === "assistant" && last?.role === "assistant") {
      last.parts.push(...parts);
      last.updatedAt = Math.max(last.updatedAt, end);
    } else messages.push({ role, parts, turn, createdAt: clock, updatedAt: end });
  }
  return messages;
}

const text = (value: unknown): MessagePart[] => (typeof value === "string" && value.trim() ? [{ kind: "text", text: value }] : []);

function partsOf(item: Json, takeFile: TakeFile): MessagePart[] {
  switch (item.type) {
    case "user_message":
    case "assistant_message":
      return [...text(item.text), ...(item.attachments ?? []).flatMap((a: Json) => takeFile(a) ?? [])];
    case "reasoning":
      return item.text?.trim() ? [{ kind: "reasoning", text: item.text }] : [];
    case "proposed_plan":
      return text(item.markdown);
    case "command_execution":
      // T3 Code also files the setup of its own folder as a command: no agent ran that one.
      return item.providerTurnId ? [tool(item, "Bash", { command: item.input, description: item.description }, item.output)] : [];
    case "file_change":
      return [edit(item)];
    case "file_search":
      return [tool(item, "Grep", { pattern: item.pattern }, item.results?.map((r: Json) => [r.fileName, r.line, r.preview].filter((v) => v !== undefined).join(":")).join("\n"))];
    case "web_search":
      return [tool(item, "WebSearch", { query: item.patterns?.join(", ") }, item.results?.map((r: Json) => [r.title, r.url].filter(Boolean).join(": ")).join("\n"))];
    case "dynamic_tool":
      return [tool(item, item.toolName ?? "Tool", item.input, outputText(item.output))];
    case "subagent":
      return [tool(item, "Task", { description: item.title ?? item.prompt, prompt: item.prompt }, item.result ?? undefined)];
    case "todo_list":
      return [tool(item, "TodoWrite", { todos: (item.steps ?? []).map((s: Json) => ({ content: s.text, status: s.status === "running" ? "in_progress" : s.status })) })];
    case "user_input_request":
      return [tool(item, "AskUserQuestion", { questions: item.questions }, item.questionAnswer && outputText(item.questionAnswer.answers))];
    case "compaction":
      return [{ kind: "compaction", status: item.status === "completed" ? "done" : "failed", beforeTokens: item.beforeTokenCount, afterTokens: item.afterTokenCount }];
    case "run_interrupt_result":
      return text("_Interrupted._");
    case "error":
      return text(item.failure?.message);
    default:
      return [];
  }
}

function tool(item: Json, name: string, input: unknown, output?: string): Extract<MessagePart, { kind: "tool" }> {
  return {
    kind: "tool",
    toolId: item.nativeItemRef?.nativeId ?? item.id,
    name,
    ...classifyTool(name, input),
    input,
    ...(output ? { output: truncate(output) } : {}),
    status: item.status === "completed" ? "done" : "error",
  };
}

function edit(item: Json): MessagePart {
  const path: string = item.fileName ?? "";
  const name = { create: "Write", delete: "Delete" }[item.operation as string] ?? "Edit";
  const diff = item.diffStr ? withPlainPaths(item.diffStr, path) : item.oldStr !== undefined || item.newStr !== undefined ? unifiedDiff(path, item.oldStr ?? "", item.newStr ?? "") : undefined;
  return { ...tool(item, name, { file_path: path }), ...(diff ? { diff } : {}) };
}

/** Git writes a Windows path, or an accent, between quotes and escaped: the diff of one file gets its real path back. */
function withPlainPaths(diff: string, path: string): string {
  const start = diff.search(/^@@ /m);
  if (start < 0 || /^diff --git /m.test(diff.slice(start))) return diff;
  const name = path.replaceAll("\\", "/");
  return `--- a/${name}\n+++ b/${name}\n${diff.slice(start)}`;
}

function outputText(output: unknown): string | undefined {
  if (output === undefined || output === null) return undefined;
  const content = typeof output === "object" && "content" in output ? output.content : output;
  if (typeof content === "string" || Array.isArray(content)) {
    const read = contentToText(content);
    if (read) return read;
  }
  return JSON.stringify(output, null, 2);
}
