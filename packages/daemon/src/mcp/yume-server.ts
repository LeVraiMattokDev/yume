import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { basename, extname, isAbsolute, resolve } from "node:path";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { McpServer } from "@modelcontextprotocol/server";
import { EXECUTION_MODES, SEND_DELIVERIES, type Message, type MessagePart, type Project, type Thread } from "@yume/protocol";
import { z } from "zod";
import type { ArtifactService } from "../artifacts.ts";
import type { Looker } from "../design/look.ts";
import { gitDiff, gitStatus } from "../git.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import { classifyTool } from "../providers/tools.ts";
import { APPROVAL_MS } from "../providers/types.ts";
import { forAgents, sessionFor } from "../handoff.ts";
import type { BakuService } from "../baku/service.ts";
import { createBakuMcpServer } from "../baku/tools.ts";
import { CHAT_UI_DESCRIPTION, CHAT_UI_GUIDE, CHAT_UI_HINT } from "../chat-ui/guide.ts";
import { checkDir } from "../settings.ts";
import type { Store } from "../store.ts";
import { isFreer, messageText, type ThreadService } from "../threads.ts";
import type { AttachmentInput, EventBus, TurnRunner } from "../turns.ts";
import { isBelow, registerArtifactTools } from "./artifact-tools.ts";
import { grantsFor, GRANT_HEADER, validProof } from "../gateway.ts";
import { DESIGN_INSTRUCTIONS, registerDesignTools } from "./design-tools.ts";
import { CLAUDE_FREE_TOOLS } from "./free-tools.ts";

export interface YumeMcpDeps {
  store: Store;
  providers: ProviderRegistry;
  turns: TurnRunner;
  threads: ThreadService;
  bus: EventBus;
  bakus: BakuService;
  artifacts: ArtifactService;
  looker: Looker;
  dataDir: string;
  version: string;
}

/** Header added by Yume when an agent calls the server from a thread (approvals, sub-threads). */
export const THREAD_HEADER = "x-yume-thread";
export const APPROVAL_TOOL = "approval_prompt";

const ARTIFACT_INSTRUCTIONS =
  "Something the user will keep, look at or reuse (a page, a diagram, a document, a script on its own): create_artifact shows it next to the conversation, update_artifact improves it. Project files stay in the project.";

/** Default wait time: below the limit of common tunnels and reverse proxies (about 100 s). */
const DEFAULT_WAIT_SECONDS = 90;
/** An agent reads the list once: the slow CLIs get longer to answer than in the app. */
const LIST_PATIENCE_MS = 15_000;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const EXCERPT = 2000;

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
const excerpt = (s: string | undefined, max = EXCERPT) => (s && s.length > max ? `${s.slice(0, max)}… (${s.length - max} more characters)` : s);

/** A compacting thread takes messages like an idle one (they wait their turn), so clients see it idle. */
const statusOf = (t: Thread) => (t.status === "compacting" ? "idle" : t.status);

const threadSummary = (t: Thread) => ({
  id: t.id,
  projectId: t.projectId,
  title: t.title,
  providerId: t.providerId,
  model: t.model,
  status: statusOf(t),
  mode: t.mode,
  effort: t.effort,
  cwd: t.cwd,
  branch: t.worktree?.branch ?? null,
  worktree: t.worktree ? { path: t.worktree.path, branch: t.worktree.branch, baseRef: t.worktree.baseRef } : null,
  parentThreadId: t.parentThreadId,
  archived: t.archivedAt !== null,
  createdAt: iso(t.createdAt),
  updatedAt: iso(t.updatedAt),
});

/** Without its setup, whose commands are the user's. */
const projectView = ({ id, name, path, scratch, createdAt, updatedAt }: Project) => ({ id, name, path, scratch, createdAt, updatedAt });

/** Message part for a remote client: full text, summarized tools (truncated output, optional diff). */
function partView(p: MessagePart, withDiffs: boolean) {
  switch (p.kind) {
    case "text":
      return { kind: "text", text: p.text };
    case "origin":
      return { kind: "origin", by: p.by, name: p.name };
    case "design":
      return { kind: "design", of: p.of };
    case "answer":
      return { kind: "answer", to: p.to };
    case "context":
      return { kind: "context", agents: p.agents };
    case "compaction":
      return { kind: "compaction", status: p.status };
    case "reasoning":
      return { kind: "reasoning", text: excerpt(p.text, 600) };
    case "tool": {
      const { title, output } = forAgents(p);
      return {
        kind: "tool",
        toolId: p.toolId,
        name: p.name,
        category: p.category ?? "other",
        title,
        status: p.status,
        output: excerpt(output),
        ...(p.diff ? (withDiffs ? { diff: excerpt(p.diff, 8000) } : { diffLines: p.diff.split("\n").length }) : {}),
      };
    }
    case "attachment":
      return { kind: "attachment", name: p.name, mime: p.mime, size: p.size, path: p.path };
    case "artifact":
      return { kind: "artifact", artifactId: p.artifactId, version: p.version, title: p.title };
    case "approval":
      return { kind: "approval", requestId: p.requestId, toolName: p.toolName, title: p.title, status: p.status };
  }
}

function messageView(m: Message, detail: "text" | "full", withDiffs: boolean) {
  const base = { id: m.id, role: m.role, turnId: m.turnId, state: m.state, at: iso(m.createdAt) };
  return detail === "text" ? { ...base, text: messageText(m) } : { ...base, parts: m.parts.map((p) => partView(p, withDiffs)) };
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".html": "text/html",
};

const attachmentSchema = z
  .object({
    name: z.string().min(1).max(200).optional().describe("File name (derived from the path if omitted)"),
    mime: z.string().min(1).max(120).optional().describe("MIME type (derived from the extension if omitted)"),
    dataBase64: z.string().max(14_000_000).optional().describe("Base64-encoded content"),
    path: z.string().min(1).max(4096).optional().describe("Or: absolute path of a file on the computer that runs Yume"),
  })
  .describe("Attachment: either dataBase64 (+ name) or path");

type AttachmentArg = z.infer<typeof attachmentSchema>;

function resolveAttachments(list: AttachmentArg[] | undefined): AttachmentInput[] {
  return (list ?? []).map((a) => {
    if (a.dataBase64) {
      if (!a.name) throw new Error("Base64 attachment: provide its name (name).");
      return { name: a.name, mime: a.mime ?? MIME_BY_EXT[extname(a.name).toLowerCase()] ?? "application/octet-stream", dataBase64: a.dataBase64 };
    }
    if (!a.path) throw new Error("Attachment: provide dataBase64 or path.");
    const file = resolve(a.path);
    if (!isAbsolute(a.path) || !existsSync(file) || !statSync(file).isFile()) throw new Error(`File not found on the computer that runs Yume: ${a.path}`);
    if (statSync(file).size > MAX_ATTACHMENT_BYTES) throw new Error(`File too large (10 MB max): ${a.path}`);
    const name = a.name ?? basename(file);
    return { name, mime: a.mime ?? MIME_BY_EXT[extname(name).toLowerCase()] ?? "application/octet-stream", dataBase64: readFileSync(file).toString("base64") };
  });
}

/** Opaque pagination cursor (offset). */
const encodeCursor = (offset: number) => Buffer.from(String(offset)).toString("base64url");
const decodeCursor = (cursor: string | undefined) => {
  if (!cursor) return 0;
  const n = Number(Buffer.from(cursor, "base64url").toString());
  if (!Number.isInteger(n) || n < 0) throw new Error("Invalid cursor");
  return n;
};

/**
 * Yume's MCP server (Streamable HTTP, stateless): an external assistant drives Yume like a user would.
 * It lists projects, threads and agents; starts a thread (agent, model, mode, worktree, attachments);
 * sends, queues or steers messages; follows a turn; reads messages and activity; answers
 * approvals; settles threads. Agents started by Yume also use it for interactive approvals
 * (Claude Code `--permission-prompt-tool`) and to create sub-threads.
 */
export function createYumeMcpServer(deps: YumeMcpDeps, callerThreadId: string | null, frameUrl: string, proof?: unknown): McpServer {
  const { store, providers, turns, threads, bus } = deps;
  const caller = callerThreadId ? store.getThread(callerThreadId) : undefined;
  const longestWait = (caller && providers.get(caller.providerId)?.toolSeconds) ?? Infinity;
  const server = new McpServer(
    { name: "yume", version: deps.version },
    {
      instructions: [
        "Yume orchestrates coding agents (Claude Code, Codex, Gemini CLI, Cursor, Antigravity, Mistral Vibe CLI) in threads that belong to projects.",
        "To delegate a task: list_projects → list_providers → create_thread (with message) → wait_for_thread until status is idle → read_thread.",
        "A busy thread still accepts send_message: delivery=queue enqueues it, steer interrupts the turn and restarts with the new message.",
        "If wait_for_thread returns pending approvals, answer with respond_approval (or let the user do it in the app).",
        `Waits are bounded (${longestWait < DEFAULT_WAIT_SECONDS ? `${longestWait} s at most` : `${DEFAULT_WAIT_SECONDS} s by default`}): call wait_for_thread again while status is running.`,
        ...(callerThreadId ? [CHAT_UI_HINT, ARTIFACT_INSTRUCTIONS, DESIGN_INSTRUCTIONS] : []),
      ].join("\n"),
    },
  );

  /** Bakus stay the user's: another agent must not write to them, nor answer what they ask. */
  const requireThread = (threadId: string) => {
    const thread = store.getThread(threadId);
    if (!thread || thread.bakuId) throw new Error(`Thread not found: ${threadId}`);
    return thread;
  };

  /** An agent never gets more freedom than its own thread has, nor through another thread. */
  const ownMode = caller?.mode;
  const checkMode = (mode: Thread["mode"]) => {
    if (ownMode && isFreer(mode, ownMode)) throw new Error(`This thread is in ${ownMode} mode, it cannot use ${mode}: ask the user to change it in the app.`);
  };

  /** What waits in a thread that did not come from the agent's own is for the user to answer. */
  const mayAnswer = (threadId: string) => !callerThreadId || isBelow(store, threadId, callerThreadId);

  /** Waits for the turn to end, a pending approval, or the timeout, as long as the client does. */
  const waitFor = async (threadId: string, timeoutSeconds: number, stopOnApproval: boolean, call: AbortSignal) => {
    const deadline = Date.now() + Math.min(timeoutSeconds, longestWait) * 1000;
    let reason: "idle" | "approval" | "timeout" = "timeout";
    while (Date.now() < deadline && !call.aborted) {
      if (!turns.isBusy(threadId)) {
        reason = "idle";
        break;
      }
      if (stopOnApproval && turns.listApprovals(threadId).length) {
        reason = "approval";
        break;
      }
      const tick = new Promise((r) => setTimeout(r, turns.isRunning(threadId) ? 400 : 50).unref());
      // Between two turns (queue draining), let the event loop move on.
      await (turns.isRunning(threadId) ? Promise.race([turns.waitForIdle(threadId), tick]) : tick);
    }
    if (reason === "timeout" && !turns.isBusy(threadId)) reason = "idle";
    return reason;
  };

  /** A thread's state after a wait: status, last reply, queue, pending approvals. */
  const threadState = (threadId: string, reason?: string) => {
    const thread = requireThread(threadId);
    const running = turns.isBusy(threadId);
    const approvals = turns.listApprovals(threadId);
    const { text: reply, state } = threads.lastAssistantText(threadId);
    return {
      threadId,
      status: running ? (approvals.length ? "waiting_approval" : "running") : statusOf(thread),
      ...(reason ? { stoppedBecause: reason } : {}),
      reply,
      replyState: state,
      queue: turns.queue(threadId).map((q) => ({ id: q.id, text: excerpt(q.text, 300), attachments: q.attachments.length })),
      pendingApprovals: (mayAnswer(threadId) ? approvals : []).map((a) => ({ requestId: a.requestId, toolName: a.toolName, title: a.title, input: a.input, at: iso(a.createdAt) })),
      ...(running ? { hint: "Turn in progress: call wait_for_thread again." } : {}),
    };
  };

  /* Projects and agents */

  server.registerTool(
    "list_projects",
    { description: "Lists the projects of Yume: code folders on the computer that runs it.", inputSchema: z.object({}) },
    async () =>
      text(
        store.listProjects().map((p) => ({
          id: p.id,
          name: p.name,
          path: p.path,
          threads: store.listThreads({ projectId: p.id }).filter((t) => !t.bakuId).length,
          updatedAt: iso(p.updatedAt),
        })),
      ),
  );

  server.registerTool(
    "add_project",
    {
      description: "Adds a project: an existing folder on the computer that runs Yume (absolute path).",
      inputSchema: z.object({ path: z.string().min(1).max(4096), name: z.string().min(1).max(120).optional() }),
    },
    async ({ path, name }) => {
      const dir = checkDir(path);
      const existing = store.projectAt(dir);
      if (existing) return text({ ...projectView(existing), alreadyKnown: true });
      const project = store.createProject({ name: name ?? basename(dir), path: dir });
      bus.publish({ type: "project.updated", project });
      return text(projectView(project));
    },
  );

  server.registerTool(
    "list_providers",
    {
      description: 'Lists the agents (providers): availability ("checking": not known yet, call again), models, capabilities (resume, MCP, interactive approvals, images).',
      inputSchema: z.object({ refresh: z.boolean().optional().describe("Re-run CLI detection") }),
    },
    async ({ refresh }) => {
      if (refresh) providers.invalidate();
      return text({
        modes: {
          "approval-required": "The agent asks for approval before editing or running anything",
          "auto-accept-edits": "Edits accepted automatically, everything else gated",
          "full-access": "Full access, no confirmation",
        },
        providers: (await providers.list(LIST_PATIENCE_MS)).map((p) => ({
          id: p.id,
          label: p.label,
          available: p.availability.state === "ready",
          availability: p.availability,
          defaultModel: p.defaultModel,
          enabled: p.enabled,
          models: p.models.map((m) => ({ id: m.id || null, label: m.label, hint: m.hint, alias: m.alias, resolved: m.resolved, efforts: m.efforts })),
          capabilities: p.capabilities,
        })),
      });
    },
  );

  /* Threads */

  server.registerTool(
    "list_threads",
    {
      description: "Lists threads (most recent first), filterable by project, status or title text. Paginated.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        status: z.enum(["idle", "running", "error"]).optional(),
        query: z.string().max(200).optional().describe("Title filter (case-insensitive)"),
        includeArchived: z.boolean().optional().describe("Include settled threads"),
        limit: z.number().int().min(1).max(200).default(50),
        cursor: z.string().optional().describe("nextCursor from a previous call"),
      }),
    },
    async ({ projectId, status, query, includeArchived, limit, cursor }) => {
      const q = query?.trim().toLowerCase();
      const all = store
        .listThreads({ projectId, includeArchived })
        .filter((t) => !t.bakuId && (!status || statusOf(t) === status) && (!q || t.title.toLowerCase().includes(q)))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const offset = decodeCursor(cursor);
      const page = all.slice(offset, offset + limit);
      return text({
        total: all.length,
        threads: page.map((t) => ({ ...threadSummary(t), queued: turns.queue(t.id).length, pendingApprovals: turns.listApprovals(t.id).length })),
        nextCursor: offset + limit < all.length ? encodeCursor(offset + limit) : null,
      });
    },
  );

  server.registerTool(
    "get_thread",
    {
      description: "Full state of a thread: summary, last reply, queue, pending approvals.",
      inputSchema: z.object({ threadId: z.string() }),
    },
    async ({ threadId }) => text({ thread: threadSummary(requireThread(threadId)), ...threadState(threadId) }),
  );

  server.registerTool(
    "create_thread",
    {
      description:
        "Creates a thread in a project (or without one: omit projectId, it then runs in the scratch folder, the home folder by default) " +
        "and, if message is given, starts the first turn right away. " +
        "workspace=worktree isolates the work in a git worktree (new branch yume/...). " +
        "When called from a Yume thread, the new thread becomes its sub-thread, in the same mode at most.",
      inputSchema: z.object({
        projectId: z.string().optional().describe("Omit for a thread without a project"),
        providerId: z.string().optional().describe("See list_providers; the default provider of the settings otherwise"),
        model: z.string().optional().describe("Model id (from list_providers); the agent's default otherwise"),
        title: z.string().max(200).optional(),
        mode: z.enum(EXECUTION_MODES as unknown as [string, ...string[]]).optional(),
        effort: z
          .string()
          .regex(/^[a-z][a-z0-9_-]{0,31}$/)
          .optional()
          .describe("Reasoning effort, one of the model's `efforts` (list_providers); the closest level is used otherwise. The default effort of the settings otherwise"),
        workspace: z.enum(["root", "worktree"]).default("root"),
        parentThreadId: z.string().optional().describe("Attach as a sub-thread of an existing thread"),
        message: z.string().max(200_000).optional().describe("First message, sent immediately"),
        attachments: z.array(attachmentSchema).max(10).optional(),
        wait: z.boolean().default(false).describe("Wait for the first turn to end (bounded by timeoutSeconds)"),
        timeoutSeconds: z.number().int().min(1).max(3600).default(DEFAULT_WAIT_SECONDS),
      }),
    },
    async (args, ctx) => {
      if (args.mode) checkMode(args.mode as Thread["mode"]);
      const attachments = resolveAttachments(args.attachments);
      const thread = await threads.create({
        projectId: args.projectId,
        providerId: args.providerId,
        model: args.model,
        title: args.title,
        mode: args.mode as Thread["mode"] | undefined,
        maxMode: ownMode,
        effort: args.effort,
        workspace: args.workspace,
        parentThreadId: args.parentThreadId ?? callerThreadId,
      });
      if (!args.message?.trim() && !attachments.length) return text({ thread: threadSummary(thread) });
      const sent = turns.submit(thread.id, args.message ?? "", attachments, "now");
      if (!args.wait) return text({ thread: threadSummary(requireThread(thread.id)), sent });
      const reason = await waitFor(thread.id, args.timeoutSeconds, true, ctx.mcpReq.signal);
      return text({ thread: threadSummary(requireThread(thread.id)), sent, ...threadState(thread.id, reason) });
    },
  );

  server.registerTool(
    "send_message",
    {
      description:
        "Sends a message to a thread. Idle thread: the turn starts. Busy thread: delivery=auto or queue enqueues it " +
        "(sent when the turn ends), steer interrupts the current turn and restarts with this message, now fails. " +
        "wait=true waits for the turn to end (or for an approval) and returns the reply.",
      inputSchema: z.object({
        threadId: z.string(),
        text: z.string().max(200_000),
        attachments: z.array(attachmentSchema).max(10).optional(),
        delivery: z.enum(SEND_DELIVERIES).default("auto"),
        wait: z.boolean().default(true),
        timeoutSeconds: z.number().int().min(1).max(3600).default(DEFAULT_WAIT_SECONDS),
      }),
    },
    async ({ threadId, text: message, attachments, delivery, wait, timeoutSeconds }, ctx) => {
      if (threadId === callerThreadId) throw new Error("A thread cannot send a message to itself.");
      checkMode(requireThread(threadId).mode);
      await threads.bringBack(threadId);
      const sent = turns.submit(threadId, message, resolveAttachments(attachments), delivery);
      if (!wait) return text({ sent, ...threadState(threadId) });
      // A queued message is only handled after the current turn: wait until its own turn.
      const reason = await waitFor(threadId, timeoutSeconds, true, ctx.mcpReq.signal);
      return text({ sent, ...threadState(threadId, reason) });
    },
  );

  server.registerTool(
    "wait_for_thread",
    {
      description:
        "Waits until the thread is idle again (or an approval is waiting for an answer), for at most timeoutSeconds. " +
        "Returns the status, the last reply, the queue and pending approvals.",
      inputSchema: z.object({
        threadId: z.string(),
        timeoutSeconds: z.number().int().min(1).max(3600).default(DEFAULT_WAIT_SECONDS),
        stopOnApproval: z.boolean().default(true).describe("Return as soon as an approval is requested"),
      }),
    },
    async ({ threadId, timeoutSeconds, stopOnApproval }, ctx) => {
      if (threadId === callerThreadId) throw new Error("A thread cannot wait for itself.");
      requireThread(threadId);
      const reason = await waitFor(threadId, timeoutSeconds, stopOnApproval, ctx.mcpReq.signal);
      return text(threadState(threadId, reason));
    },
  );

  server.registerTool(
    "read_thread",
    {
      description:
        "Reads a thread's messages, oldest to newest, in pages. before (message id) goes back in history, " +
        "after returns only later messages. detail=full returns the parts (text, tools, approvals, attachments).",
      inputSchema: z.object({
        threadId: z.string(),
        limit: z.number().int().min(1).max(200).default(20),
        before: z.string().optional().describe("Messages before this id (previous page)"),
        after: z.string().optional().describe("Messages after this id (incremental follow-up)"),
        detail: z.enum(["text", "full"]).default("text"),
        includeDiffs: z.boolean().default(false).describe("With detail=full: include edit diffs"),
      }),
    },
    async ({ threadId, limit, before, after, detail, includeDiffs }) => {
      const thread = requireThread(threadId);
      const all = turns.messages(threadId);
      let start = 0;
      let end = all.length;
      if (after) {
        const i = all.findIndex((m) => m.id === after);
        if (i < 0) throw new Error(`Message not found: ${after}`);
        start = i + 1;
        end = Math.min(all.length, start + limit);
      } else {
        if (before) {
          const i = all.findIndex((m) => m.id === before);
          if (i < 0) throw new Error(`Message not found: ${before}`);
          end = i;
        }
        start = Math.max(0, end - limit);
      }
      const page = all.slice(start, end);
      return text({
        thread: threadSummary(thread),
        running: turns.isRunning(threadId),
        total: all.length,
        messages: page.map((m) => messageView(m, detail, includeDiffs)),
        olderCursor: start > 0 ? page[0]?.id : null,
        newerCursor: end < all.length ? page.at(-1)?.id ?? null : null,
      });
    },
  );

  server.registerTool(
    "get_thread_activity",
    {
      description:
        "A thread's activity: tool calls (read, command, edit, MCP, ...) and approvals, oldest to newest, paginated. " +
        "turnId restricts to one turn.",
      inputSchema: z.object({
        threadId: z.string(),
        turnId: z.string().optional(),
        limit: z.number().int().min(1).max(500).default(50),
        cursor: z.string().optional().describe("nextCursor from a previous call"),
        includeDiffs: z.boolean().default(false),
      }),
    },
    async ({ threadId, turnId, limit, cursor, includeDiffs }) => {
      requireThread(threadId);
      const items = turns
        .messages(threadId)
        .filter((m) => m.role === "assistant" && (!turnId || m.turnId === turnId))
        .flatMap((m) =>
          m.parts
            .filter((p) => p.kind === "tool" || p.kind === "approval")
            .map((p) => ({ turnId: m.turnId, messageId: m.id, at: iso(m.createdAt), ...partView(p, includeDiffs) })),
        );
      const offset = decodeCursor(cursor);
      return text({
        total: items.length,
        items: items.slice(offset, offset + limit),
        nextCursor: offset + limit < items.length ? encodeCursor(offset + limit) : null,
      });
    },
  );

  server.registerTool(
    "get_thread_changes",
    {
      description: "Git changes in the thread's folder (branch, A/M/D files) and, if path is given, that file's diff.",
      inputSchema: z.object({ threadId: z.string(), path: z.string().max(4096).optional() }),
    },
    async ({ threadId, path }) => {
      const thread = requireThread(threadId);
      const status = await gitStatus(thread.cwd);
      if (!path) return text({ status });
      const oldPath = status.files.find((f) => f.path === path)?.oldPath;
      return text({ status, diff: await gitDiff(thread.cwd, path, { oldPath }) });
    },
  );

  server.registerTool(
    "update_thread",
    {
      description: "Renames a thread or changes its agent, model or mode (applies from the next turn).",
      inputSchema: z.object({
        threadId: z.string(),
        title: z.string().min(1).max(200).optional(),
        providerId: z.string().optional(),
        model: z.string().nullable().optional(),
        mode: z.enum(EXECUTION_MODES as unknown as [string, ...string[]]).optional(),
      }),
    },
    async ({ threadId, title, providerId, model, mode }) => {
      const existing = requireThread(threadId);
      if (mode !== undefined) checkMode(mode as Thread["mode"]);
      if (providerId !== undefined && providerId !== existing.providerId) {
        if (turns.isRunning(threadId)) throw new Error("Turn in progress: wait for it to end before switching agents.");
        if (!providers.get(providerId)) throw new Error(`Unknown provider: ${providerId}`);
      }
      if (title !== undefined) turns.manualTitle(threadId);
      const thread = store.updateThread(threadId, {
        ...(title !== undefined ? { title } : {}),
        ...(providerId !== undefined && providerId !== existing.providerId ? { providerId, providerSessionId: sessionFor(existing, providerId) } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(mode !== undefined ? { mode: mode as Thread["mode"] } : {}),
        updatedAt: existing.updatedAt,
      });
      bus.publish({ type: "thread.updated", thread });
      return text(threadSummary(thread));
    },
  );

  server.registerTool(
    "interrupt_thread",
    {
      description: "Interrupts a thread's current turn (the queue is kept).",
      inputSchema: z.object({ threadId: z.string() }),
    },
    async ({ threadId }) => text({ interrupted: turns.interrupt(requireThread(threadId).id) }),
  );

  server.registerTool(
    "remove_queued_message",
    {
      description: "Removes a message from a thread's queue.",
      inputSchema: z.object({ threadId: z.string(), queueId: z.string() }),
    },
    async ({ threadId, queueId }) => text({ removed: turns.dequeue(requireThread(threadId).id, queueId), queue: turns.queue(threadId) }),
  );

  server.registerTool(
    "send_queued_now",
    {
      description:
        "Sends a queued message (with its attachments) right away: the current turn is steered to this message.",
      inputSchema: z.object({ threadId: z.string(), queueId: z.string() }),
    },
    async ({ threadId, queueId }) => {
      if (threadId === callerThreadId) throw new Error("A thread cannot steer itself.");
      requireThread(threadId);
      return text({ promoted: turns.promote(threadId, queueId), queue: turns.queue(threadId) });
    },
  );

  server.registerTool(
    "settle_thread",
    {
      description:
        "Settles a thread: stops the turn and the terminal, archives the thread. Queued messages wait until it is reopened. removeWorktree also deletes the worktree folder: its pending changes are committed first, and the branch stays.",
      inputSchema: z.object({ threadId: z.string(), removeWorktree: z.boolean().default(false) }),
    },
    async ({ threadId, removeWorktree }) => {
      if (threadId === callerThreadId) throw new Error("A thread cannot settle itself.");
      requireThread(threadId);
      return text(threadSummary(await threads.settle(threadId, removeWorktree)));
    },
  );

  server.registerTool(
    "reopen_thread",
    { description: "Reopens a settled thread.", inputSchema: z.object({ threadId: z.string() }) },
    async ({ threadId }) => {
      requireThread(threadId);
      return text(threadSummary(await threads.reopen(threadId)));
    },
  );

  /* Approvals */

  server.registerTool(
    "list_approvals",
    {
      description: "Pending approval requests, for one thread or for all. An agent only sees those of its sub-threads.",
      inputSchema: z.object({ threadId: z.string().optional() }),
    },
    async ({ threadId }) =>
      text(
        turns.listApprovals(threadId).flatMap((a) => {
          const thread = store.getThread(a.threadId);
          return thread && !thread.bakuId && mayAnswer(thread.id) ? [{ ...a, createdAt: iso(a.createdAt), threadTitle: thread.title }] : [];
        }),
      ),
  );

  server.registerTool(
    "respond_approval",
    {
      description: "Allows or denies a pending approval request (like the card buttons in the app). An agent only answers for its sub-threads.",
      inputSchema: z.object({ threadId: z.string(), requestId: z.string(), decision: z.enum(["allow", "deny"]) }),
    },
    async ({ threadId, requestId, decision }) => {
      if (threadId === callerThreadId) throw new Error("An agent cannot approve its own requests.");
      const { mode } = requireThread(threadId);
      if (!mayAnswer(threadId)) throw new Error("An agent only answers the requests of its sub-threads: the user answers this one.");
      if (decision === "allow") checkMode(mode);
      const ok = turns.respondApproval(threadId, requestId, decision);
      if (!ok) throw new Error("Request not found or already handled.");
      return text({ ok, decision });
    },
  );

  // Only the replies of a thread are drawn by the app.
  if (callerThreadId) {
    registerChatUiGuide(server);
    if (process.env.YUME_LOCAL_PROXY === "1" && caller && !caller.bakuId && validProof(callerThreadId, proof)) {
      server.registerTool("gateway_chat", {
        description: "Send text to OpenAI GPT-4.1 mini using this thread's temporary paid grant. Only on explicit user request.",
        inputSchema: z.object({ prompt: z.string().trim().min(1).max(8192) }),
      }, async ({ prompt }) => {
        requireThread(callerThreadId);
        const reply = await grantsFor(store).request(callerThreadId, "chat", prompt);
        return { content: [{ type: "text" as const, text: reply }] };
      });
    }
    registerArtifactTools(server, deps, callerThreadId);
    registerDesignTools(server, { ...deps, frameUrl }, callerThreadId);
  }
  registerApprovalTool(server, turns, callerThreadId);
  return server;
}

function registerChatUiGuide(server: McpServer) {
  server.registerTool("chat_ui_guide", { description: CHAT_UI_DESCRIPTION, inputSchema: z.object({}) }, async () => text(CHAT_UI_GUIDE));
}

/** Approval tool in the format Claude Code expects (`--permission-prompt-tool`). */
function registerApprovalTool(server: McpServer, turns: TurnRunner, callerThreadId: string | null) {
  server.registerTool(
    APPROVAL_TOOL,
    {
      description: "Reserved for Yume: asks the user to allow a tool (approval card in the thread).",
      inputSchema: z.object({
        tool_name: z.string(),
        input: z.record(z.string(), z.unknown()).default({}),
        tool_use_id: z.string().optional(),
      }),
    },
    async ({ tool_name, input, tool_use_id }, ctx) => {
      if (!callerThreadId) return text({ behavior: "deny", message: "Approval requested outside a Yume thread." });
      // A Baku's own questions come from its tools: its agent does not get to write them.
      if (tool_name.startsWith("baku:")) return text({ behavior: "deny", message: "Not a tool of the agent." });
      // The user's own Claude Code settings can still make it ask.
      if (CLAUDE_FREE_TOOLS.includes(tool_name)) return text({ behavior: "allow", updatedInput: input });
      const request = { toolName: tool_name, toolId: tool_use_id, title: classifyTool(tool_name, input).title, input, expiresInMs: APPROVAL_MS };
      const decision = await turns.requestApproval(callerThreadId, request, ctx.mcpReq.signal);
      return text(
        decision === "allow"
          ? { behavior: "allow", updatedInput: input }
          : { behavior: "deny", message: "The user denied this action in Yume." },
      );
    },
  );
}

/** Where the browser that looks at artifacts finds their frame: the way the agent, on the same machine, came. */
function frameUrl({ localAddress = "", localPort }: Socket) {
  return `http://${localAddress.includes(":") ? `[${localAddress}]` : localAddress}:${localPort}/frame/artifact`;
}

/** What answers each call of an agent, by thread and request. */
const calls = new Map<string, McpServer>();

/** Handles an HTTP request on /mcp (authentication done upstream). */
export async function handleYumeMcpRequest(deps: YumeMcpDeps, req: IncomingMessage, res: ServerResponse) {
  const header = req.headers[THREAD_HEADER];
  const caller = typeof header === "string" ? deps.store.getThread(header) : undefined;
  // The agent of a thread that was deleted: nothing here is for it any more.
  if (header !== undefined && !caller) return void res.writeHead(403).end();
  let server: McpServer;
  if (caller?.bakuId) {
    // Its agent drives its own browser, never the user's threads.
    const { toolSeconds } = deps.providers.get(caller.providerId) ?? {};
    server = createBakuMcpServer({ bakus: deps.bakus, turns: deps.turns, dataDir: deps.dataDir, version: deps.version, toolSeconds }, deps.bakus.require(caller.bakuId), caller);
    registerChatUiGuide(server);
    // The others ask through Yume's own channels.
    if (caller.providerId === "claude-code") registerApprovalTool(server, deps.turns, caller.id);
  } else server = createYumeMcpServer(deps, caller?.id ?? null, frameUrl(req.socket), req.headers[GRANT_HEADER]);
  const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: false });
  // Each request has its own server: an agent that gives up on a call says so to another one.
  transport.onmessage = (message) => {
    if (!caller || !("method" in message)) return;
    if ("id" in message) calls.set(`${caller.id} ${message.id}`, server);
    else if (message.method === "notifications/cancelled") void calls.get(`${caller.id} ${message.params?.requestId}`)?.close();
  };
  res.on("close", () => {
    for (const [key, answering] of calls) if (answering === server) calls.delete(key);
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}
