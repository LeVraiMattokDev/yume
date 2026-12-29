import type { Message, MessagePart, Thread } from "@yume/protocol";

type ToolPart = Extract<MessagePart, { kind: "tool" }>;

/**
 * Context handoff: when an agent joins a thread it has not followed (switch to another agent, or a
 * session that could not be resumed), it receives the earlier conversation before the new message.
 * Same agent with another model needs nothing: the CLI resumes its own session.
 */

/**
 * What an agent may know of a tool call. The setup of a worktree names the user's own commands, and prints what
 * they or a dependency wrote: no agent was given that.
 */
export const forAgents = ({ name, title, output }: ToolPart) => (name === "setup" ? { title: "Worktree setup" } : { title, output });

/** Session to resume when a thread switches to `providerId`: that agent's own, if it already had one. */
export function sessionFor(thread: Thread, providerId: string): string | null {
  return thread.sessions?.[providerId]?.sessionId ?? null;
}

/** Characters sent inline, about 15k tokens. Beyond that the oldest turns are left out (they stay in the file). */
export const INLINE_BUDGET = 60_000;
/** A prompt passed as a command line argument (Windows caps it near 32k chars): only the end, and the file. */
export const ARGV_BUDGET = 6_000;

export interface HandoffInput {
  /** Earlier messages to share, oldest first (never the current turn's). */
  messages: Message[];
  /** Author of an assistant message: "Claude Code (Claude Opus 5.5)". */
  authorOf: (m: Message) => string;
  /** Agent name only, for the thread notice: "Claude Code". */
  agentOf: (m: Message) => string;
  /** False: the agent already has its session and only missed these messages. */
  fresh: boolean;
  cwd: string;
  branch: string | null;
  /** Where the full transcript is written, named in the prompt. */
  file: string;
  budget?: number;
}

export interface Handoff {
  /** Prompt prefix within the budget. */
  text: string;
  /** Short prefix for a prompt passed as an argument: the latest messages and the file to read. */
  tail: string;
  /** The whole transcript, nothing left out, for the file. */
  full: string;
  messages: number;
  omitted: number;
  agents: string[];
}

/** Earlier conversation as a prompt prefix, or null when there is nothing worth sharing. */
export function buildHandoff(input: HandoffInput): Handoff | null {
  const budget = input.budget ?? INLINE_BUDGET;
  const blocks = input.messages.map((m) => ({ m, text: renderMessage(m, input.authorOf(m)) })).filter((b) => b.text);
  if (!blocks.length) return null;
  const agents = [...new Set(blocks.filter((b) => b.m.role === "assistant").map((b) => input.agentOf(b.m)))];

  const intro = input.fresh
    ? "This thread started with another agent. Here is the conversation so far."
    : "While you were away, another agent worked in this thread. Here is what happened since your last turn.";
  const where = input.branch ? `${input.cwd} (branch ${input.branch})` : input.cwd;
  const header = [
    intro,
    "It is context only, not a new request: the new message comes after it.",
    `Edits it mentions are already applied in ${where}. Run git status or git diff for the real state.`,
  ];
  const wrap = (lines: string[], body: string) => `<previous_conversation>\n${lines.join("\n")}\n\n${body}\n</previous_conversation>\n\nNew message:\n`;

  const full = `${wrap(header, blocks.map((b) => b.text).join("\n\n"))}`;

  // Within the budget: the first user message (usually the goal), then the latest turns.
  const room = budget - header.join("\n").length - 400;
  const cap = Math.floor(room / 3);
  const sized = blocks.map((b) => (b.text.length > cap ? cut(b.text, cap) : b.text));
  const kept = selectWithin(sized, blocks.map((b) => b.m.role), room);
  const omitted = blocks.length - kept.length;
  const body: string[] = [];
  kept.forEach((i, n) => {
    if (n > 0 && i !== kept[n - 1]! + 1) body.push(`[${i - kept[n - 1]! - 1} earlier messages left out]`);
    body.push(sized[i]!);
  });
  const fileLine = `Full transcript, nothing left out: ${input.file}`;
  const text = wrap(omitted ? [...header, `${omitted} messages were left out to keep this short. ${fileLine}`] : [...header, fileLine], body.join("\n\n"));

  // Argument form: as many of the latest messages as fit, and the file to read first.
  const tailBody: string[] = [];
  let used = 0;
  for (let i = sized.length - 1; i >= 0; i--) {
    const piece = sized[i]!.length > ARGV_BUDGET / 2 ? cut(sized[i]!, ARGV_BUDGET / 2) : sized[i]!;
    if (used + piece.length > ARGV_BUDGET && tailBody.length) break;
    tailBody.unshift(piece);
    used += piece.length;
  }
  const tail = wrap([...header, `Read the full transcript first: ${input.file}`, "Latest messages:"], tailBody.join("\n\n"));

  return { text, tail, full, messages: blocks.length, omitted, agents };
}

/** Indexes kept, in order: the first user message, then the newest ones while they fit. */
function selectWithin(texts: string[], roles: Message["role"][], room: number): number[] {
  const total = texts.reduce((n, t) => n + t.length + 2, 0);
  if (total <= room) return texts.map((_, i) => i);
  const kept = new Set<number>();
  let used = 0;
  const first = roles.indexOf("user");
  if (first >= 0) {
    kept.add(first);
    used += texts[first]!.length + 2;
  }
  for (let i = texts.length - 1; i >= 0; i--) {
    if (kept.has(i)) continue;
    const size = texts[i]!.length + 2;
    if (used + size > room) break;
    kept.add(i);
    used += size;
  }
  return [...kept].sort((a, b) => a - b);
}

/** Head and tail of a long text, with what was cut in between. */
function cut(text: string, max: number): string {
  const half = Math.floor((max - 40) / 2);
  return `${text.slice(0, half)}\n[... ${text.length - half * 2} chars left out ...]\n${text.slice(-half)}`;
}

/** One message as text: what was said, and one line per tool call. Thinking and tool output stay out. */
function renderMessage(m: Message, author: string): string {
  if (m.role === "system") return "";
  const lines: string[] = [];
  for (const p of m.parts) {
    const line = renderPart(p);
    if (line) lines.push(line);
  }
  if (!lines.length) return "";
  return `### ${m.role === "user" ? "User" : author}\n${lines.join("\n")}`;
}

function renderPart(p: MessagePart): string {
  switch (p.kind) {
    case "text":
      return p.text.trim();
    case "tool":
      return `- ${forAgents(p).title}${p.status === "error" ? " (failed)" : p.status === "running" ? " (stopped)" : ""}`;
    case "origin":
      return p.by === "routine" ? `(Routine "${p.name}")` : `(From ${p.name}, another Baku)`;
    case "design":
      return "(Asked for a design)";
    case "answer":
      return "(Sent with the interface of a reply)";
    case "attachment":
      return `- Attached: ${p.name} (${p.path})`;
    case "artifact":
      return `- Artifact "${p.title}" (id ${p.artifactId}, version ${p.version})`;
    case "approval":
      return `- ${p.status === "allowed" ? "Allowed" : p.status === "denied" ? "Denied" : "Not answered"}: ${p.title}`;
    default:
      return "";
  }
}
