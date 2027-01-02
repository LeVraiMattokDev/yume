import { z } from "zod";
import type { FileView } from "./file-view.ts";
import { ARTIFACT_TITLE_MAX, DESIGN_KINDS, type Artifact, type ArtifactVersion, type ArtifactVersionInfo, type DesignKind } from "./artifacts.ts";
import { BAKU_COATS, BAKU_MARKS, ROUTINE_MIN_MINUTES } from "./baku.ts";
import type { Baku, BakuAllowed, BakuNote, BakuRoutine, BakuState } from "./baku.ts";
import { MAX_CONTENDERS, MIN_CONTENDERS, type Comparison, type ContenderChanges, type WorktreeLeft } from "./compare.ts";
import type {
  PendingApproval,
  QueuedMessage,
  DaemonInfo,
  FileEntry,
  FileListing,
  FilePreview,
  GitDiff,
  GitFileChange,
  GitLogEntry,
  GitOverview,
  GitStatus,
  McpServerInfo,
  McpToolInfo,
  Message,
  MessageHit,
  PageProbe,
  Project,
  ProviderInfo,
  ProviderUsage,
  PullRequestReport,
  Settings,
  TerminalSession,
  TerminalSummary,
  Thread,
  ThreadUsage,
  UsageReport,
  UsageTotals,
} from "./entities.ts";
import { PUSH_LOCALES, type Device, type RemoteAddress, type TunnelStatus } from "./devices.ts";
import type { DaemonEvent } from "./events.ts";
import { MAX_MESSAGE, MAX_TERMINAL_SLOTS, PROMPT_NAME_MAX, PROMPT_TEXT_MAX, SEARCH_MAX } from "./limits.ts";
import type { PairingOffer } from "./pairing.ts";

/* ------------------------------------------------------------------ */
/* Parameter schemas (validated by the daemon)                        */
/* ------------------------------------------------------------------ */

const id = z.string().min(1).max(128);
const sendId = z.string().regex(/^[0-9a-f]{32}$/);
/** Only full Git object ids. The daemon checks the commit against this thread's history. */
const commitId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i);
/** Clients that received a git.status revision can bind a change to the files they reviewed. */
const expectedRevision = z.string().regex(/^[0-9a-f]{64}$/).optional();
/** The reader's IANA time zone: days and hours are cut in it. */
const timeZone = z.string().min(1).max(64);
const mode = z.enum(["approval-required", "auto-accept-edits", "full-access"]);
/** Reasoning effort level ("high"); null: the agent's own setting. */
const effort = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).nullable();

/** Attachment sent with a message (10 MB max per file). */
export const SEND_DELIVERIES = ["auto", "now", "queue", "steer"] as const;
export type SendDelivery = (typeof SEND_DELIVERIES)[number];
const sendDelivery = z.enum(SEND_DELIVERIES);

export const attachmentInput = z.object({
  name: z.string().min(1).max(200),
  mime: z.string().min(1).max(120),
  dataBase64: z.string().max(14_000_000),
});

const mcpTransport = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    cwd: z.string().optional(),
  }),
  z.object({
    type: z.literal("http"),
    url: z.url(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
]);

const bakuLook = z.object({ coat: z.enum(BAKU_COATS), mark: z.enum(BAKU_MARKS) });
const share = z.number().min(0).max(1);
const minutes = z.number().int().min(ROUTINE_MIN_MINUTES).max(7 * 24 * 60);
const webUrl = z.url({ protocol: /^https?$/ }).max(4096);

export const routineTrigger = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("every"), minutes }),
  z.object({
    kind: z.literal("daily"),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable(),
  }),
  z.object({ kind: z.literal("once"), at: z.number().int().positive() }),
  z.object({ kind: z.literal("watch"), url: webUrl, minutes }),
]);

const bakuInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("mouse"),
    action: z.enum(["move", "down", "up"]),
    x: share,
    y: share,
    button: z.enum(["left", "right", "middle", "none"]),
    clicks: z.number().int().min(0).max(3),
    modifiers: z.number().int().min(0).max(15),
  }),
  z.object({ type: z.literal("wheel"), x: share, y: share, dx: z.number(), dy: z.number(), modifiers: z.number().int().min(0).max(15) }),
  z.object({
    type: z.literal("key"),
    action: z.enum(["down", "up"]),
    key: z.string().min(1).max(32),
    code: z.string().max(32),
    keyCode: z.number().int().min(0).max(255),
    modifiers: z.number().int().min(0).max(15),
  }),
  z.object({ type: z.literal("text"), text: z.string().min(1).max(100_000) }),
]);

/** The folder of a thread, or the one a new thread would start in: a project's, else the `scratchDir` setting. */
const root = { threadId: id.optional(), projectId: id.optional() };

const command = z.string().trim().min(1).max(2000).nullable();
const projectSetup = z.object({ copy: z.array(z.string().trim().min(1).max(1000)).max(50), install: command, run: command });

export const rpcParamSchemas = {
  "daemon.info": z.object({}),
  "providers.list": z.object({ refresh: z.boolean().optional() }),
  "projects.list": z.object({}),
  "projects.create": z.object({ name: z.string().min(1).max(120), path: z.string().min(1) }),
  "projects.update": z.object({ projectId: id, name: z.string().trim().min(1).max(120).optional(), setup: projectSetup.nullable().optional() }),
  /** Removes the project from Yume only (database rows). Files and folders on disk are never touched. */
  "projects.delete": z.object({ projectId: id }),
  /** Whether the project folder is a git repository (a worktree needs one). */
  "projects.git": z.object({ projectId: id }),
  "threads.list": z.object({ projectId: id.optional(), includeArchived: z.boolean().optional() }),
  "threads.create": z.object({
    /** Omitted: thread without a project, in the `scratchDir` folder (home folder by default). */
    projectId: id.optional(),
    providerId: z.string().min(1),
    model: z.string().nullable().optional(),
    title: z.string().max(200).optional(),
    mode: mode.optional(),
    /** Omitted: the `defaultEffort` setting. */
    effort: effort.optional(),
    /** "root": project root. "worktree": isolated git worktree with its own branch. */
    worktreeTitle: z.string().max(200).optional(),
    workspace: z.enum(["root", "worktree"]).optional(),
    parentThreadId: id.optional(),
  }),
  "threads.update": z.object({
    threadId: id,
    title: z.string().min(1).max(200).optional(),
    providerId: z.string().min(1).optional(),
    model: z.string().nullable().optional(),
    mode: mode.optional(),
    effort: effort.optional(),
    crossProvider: z.boolean().optional(),
    archived: z.boolean().optional(),
  }),
  /** The note about the other providers that the thread's next turn goes with; null: none. */
  "threads.agentNote": z.object({ threadId: id }),
  /** Settle: archives the thread and, if requested, removes its worktree (the branch is kept). */
  "threads.settle": z.object({ threadId: id, removeWorktree: z.boolean().default(false) }),
  "threads.delete": z.object({ threadId: id }),
  "threads.messages": z.object({ threadId: id }),
  /** Finds text in the messages of every thread, latest first. A new search ends the client's previous one. */
  "threads.search": z.object({ query: z.string().trim().min(1).max(SEARCH_MAX), limit: z.number().int().min(1).max(50).default(20) }),
  /** Removes a user message and everything after it; `restoreFiles` puts the worktree back as it was before that turn. */
  "threads.rewind": z.object({
    threadId: id, messageId: id, restoreFiles: z.boolean(), includeAttachments: z.boolean().optional(),
    /** The last message the user could see when they confirmed, before fetching the draft. */
    expectedLastMessageId: id.optional(),
  }),
  /** Read the text and files while the original still exists. Neither variant changes the thread. */
  "threads.draft": z.discriminatedUnion("source", [
    z.object({ threadId: id, source: z.literal("queue"), queueId: id }),
    z.object({ threadId: id, source: z.literal("message"), messageId: id }),
  ]),
  /** Turns of the thread whose files can be restored (worktree threads). */
  "threads.checkpoints": z.object({ threadId: id }),
  "threads.subscribe": z.object({ threadId: id }),
  "threads.unsubscribe": z.object({ threadId: id }),
  "threads.send": z.object({
    threadId: id,
    /** A random id per submission, reused if its acknowledgement is lost. */
    requestId: sendId.optional(),
    text: z.string().max(MAX_MESSAGE),
    attachments: z.array(attachmentInput).max(10).optional(),
    /** What the message asks to be designed: the agent is told to follow Yume's design guide. */
    design: z.enum(DESIGN_KINDS).optional(),
    /** The interface the message was sent with, as in its `answer` part. */
    answerTo: id.optional(),
    /** An earlier message of the thread, whose files go along again. */
    filesOf: id.optional(),
    /**
     * If a turn is already running: "auto" and "queue" queue the message (sent when the turn ends),
     * "steer" interrupts the turn and restarts right away with this message, "now" rejects.
     */
    delivery: sendDelivery.optional(),
  }),
  "threads.receipt": z.object({ threadId: id, requestId: sendId }),
  "threads.queue": z.object({ threadId: id }),
  /** `files`: gives those of the message back, to write it again. */
  "threads.dequeue": z.object({ threadId: id, queueId: id, files: z.boolean().optional() }),
  "threads.promote": z.object({ threadId: id, queueId: id }),
  "threads.interrupt": z.object({ threadId: id }),
  /** Has the agent summarize its session to free its context window; answers once it is done. */
  "threads.compact": z.object({ threadId: id }),
  /** Tokens and cost of all the thread's finished turns. */
  "threads.usage": z.object({ threadId: id }),
  /** Why the thread's last turn failed, for a client that was not there when it did. */
  "threads.failure": z.object({ threadId: id }),
  /** `remember` with "allow": later requests of the same tool on this thread are allowed without asking. */
  "approvals.respond": z.object({ threadId: id, requestId: id, decision: z.enum(["allow", "deny"]), remember: z.boolean().optional() }),
  "approvals.list": z.object({ threadId: id.optional() }),
  /** What `remember` lets through on this thread, as its cards named it: "Run", "MCP · notes · write". */
  "approvals.allowed": z.object({ threadId: id }),
  /** Asks again about all of it. */
  "approvals.askAgain": z.object({ threadId: id }),
  "git.status": z.object({ threadId: id }),
  /** The latest 100 commits in the thread's folder. */
  "git.log": z.object({ threadId: id }),
  /** One commit against its first parent, or the empty tree for an initial commit. */
  "git.commitFiles": z.object({ threadId: id, commit: commitId }),
  "git.commitDiff": z.object({
    threadId: id,
    commit: commitId,
    path: z.string().min(1).max(4096),
    oldPath: z.string().min(1).max(4096).optional(),
    images: z.boolean().optional(),
  }),
  /**
   * `oldPath`: the name a renamed file had, to tell what changed in it. `committed` (worktree threads): what its
   * commits did to the file, instead of what is not committed yet. `images`: with both versions of an image.
   */
  "git.diff": z.object({
    threadId: id,
    path: z.string().min(1).max(4096),
    oldPath: z.string().min(1).max(4096).optional(),
    committed: z.boolean().optional(),
    images: z.boolean().optional(),
  }),
  /** Puts one file back as in HEAD (edits undone, new file deleted). Only inside the thread's folder. */
  "git.discard": z.object({ threadId: id, path: z.string().min(1).max(4096), expectedRevision }),
  /** Drops every uncommitted change of a worktree thread. Refused for threads in the project folder. */
  "git.discardAll": z.object({ threadId: id, expectedRevision }),
  /** Commits `paths` (all changed files of the thread's folder when omitted). A file taken out with `git rm --cached` is committed as removed, and stays untracked. */
  "git.commit": z.object({
    threadId: id, message: z.string().min(1).max(10_000), expectedRevision,
    paths: z.array(z.string().min(1).max(4096)).max(5000).optional(),
  }),
  /** Worktree thread: commits ahead of its base branch, and the files they change. */
  "git.branch": z.object({ threadId: id }),
  /** Any thread of a repository, archived ones too: its branch against its base, and its latest commits. */
  "git.overview": z.object({ threadId: id }),
  /** The pull request of the thread's branch, read with the GitHub CLI. Kept a few seconds unless `refresh`. */
  "git.pullRequestStatus": z.object({ threadId: id, refresh: z.boolean().optional() }),
  /** Worktree thread: merges its branch into the base branch, in the project folder. */
  "git.merge": z.object({ threadId: id, expected: z.object({ head: commitId, baseHead: commitId }).optional() }),
  "github.yumeStar": z.object({ action: z.enum(["check", "star"]) }),
  /** Worktree thread: pushes its branch and opens a pull request (gh CLI, else the compare page). */
  "git.pullRequest": z.object({ threadId: id, expectedHead: commitId.optional() }),
  /** Opens a file of the thread in VS Code or the system's default app (daemon on this computer only). */
  "files.open": z.object({ threadId: id, path: z.string().min(1).max(4096), line: z.number().int().positive().optional() }),
  /** Shows the thread's folder in the file manager of the system (daemon on this computer only). */
  "files.reveal": z.object({ threadId: id }),
  /** Opens the thread's folder in an editor (daemon on this computer only). */
  "files.openInEditor": z.object({ threadId: id }),
  /** What a folder holds ("" for the root); paths always relative, never outside the root. */
  "files.list": z.object({ ...root, path: z.string().max(4096) }),
  /** Files and folders for @ mentions, or just files with fuzzy matching in Quick Open. */
  "files.find": z.object({ ...root, query: z.string().min(1).max(4096), mode: z.literal("open").optional() }),
  "files.view": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  "files.system": z.object({ threadId: id, path: z.string().min(1).max(4096), action: z.enum(["open", "reveal"]) }),
  "files.read": z.object({ threadId: id, path: z.string().min(1).max(4096) }),
  /** A file sent with a message of the thread, by its name in the thread's attachments folder (images come back as a data URL). */
  "attachments.read": z.object({ threadId: id, file: z.string().min(1).max(255) }),
  /** Reads a page's headers to tell whether it can be framed. http and https only. */
  "browser.probe": z.object({ url: z.string().url().max(4096) }),
  "compare.list": z.object({}),
  /** Creates one worktree thread per contender, all from the same commit, then sends them the same message. */
  "compare.start": z.object({
    projectId: id,
    title: z.string().trim().min(1).max(200),
    text: z.string().max(MAX_MESSAGE),
    attachments: z.array(attachmentInput).max(10).optional(),
    design: z.enum(DESIGN_KINDS).optional(),
    mode: mode.optional(),
    contenders: z.array(z.object({ providerId: z.string().min(1), model: z.string().nullable(), effort })).min(MIN_CONTENDERS).max(MAX_CONTENDERS),
  }),
  "compare.rename": z.object({ comparisonId: id, title: z.string().trim().min(1).max(200) }),
  "compare.changes": z.object({ comparisonId: id }),
  /** One contender's version of a file, against the commit they all started from. */
  "compare.diff": z.object({
    comparisonId: id,
    threadId: id,
    path: z.string().min(1).max(4096),
    oldPath: z.string().min(1).max(4096).optional(),
    images: z.boolean().optional(),
  }),
  /** Commits the contender's pending changes with `message`, then merges its branch into the base branch. */
  "compare.keep": z.object({ comparisonId: id, threadId: id, message: z.string().trim().min(1).max(10_000) }),
  /** Settles contenders. Before a worktree is removed, its pending changes are committed to its branch. */
  "compare.settle": z.object({ comparisonId: id, threadIds: z.array(id).min(1).max(MAX_CONTENDERS), removeWorktrees: z.boolean() }),
  "terminal.list": z.object({ threadId: id }),
  "terminal.open": z.object({
    threadId: id,
    slot: z.number().int().min(1).max(MAX_TERMINAL_SLOTS).default(1),
    /** A listed shell must still own its slot. Null reserves an empty slot. Omit for open-or-create. */
    expectedTerminalId: id.nullable().optional(),
    cols: z.number().int().min(10).max(1000),
    rows: z.number().int().min(4).max(500),
  }),
  "terminal.input": z.object({ terminalId: id, data: z.string().max(1_000_000) }),
  "terminal.resize": z.object({ terminalId: id, cols: z.number().int().min(10).max(1000), rows: z.number().int().min(4).max(500) }),
  "terminal.close": z.object({ terminalId: id }),
  "pairing.start": z.object({}),
  "devices.list": z.object({}),
  /** Shuts a phone out at once. A phone can only remove itself. */
  "devices.remove": z.object({ deviceId: id }),
  /** From a phone: where to send its notifications, and which ones. `token` null: none. */
  "devices.push": z.object({
    token: z.string().regex(/^(Expo|Exponent)PushToken\[[\w-]{1,128}\]$/).nullable(),
    locale: z.enum(PUSH_LOCALES),
    approvals: z.boolean(),
    finished: z.boolean(),
  }),
  /** Every address that leads to this daemon now, for a phone to keep. */
  "remote.addresses": z.object({}),
  /** Connected node name for the MCP Funnel guide, even before it serves Yume. */
  "remote.tailnetHost": z.object({}),
  "tunnel.status": z.object({}),
  /** Opens a public address for paired phones (Cloudflare quick tunnel). It takes minutes: `tunnel.updated` tells the rest. */
  "tunnel.start": z.object({}),
  "tunnel.stop": z.object({}),
  "gateway.task": z.object({ threadId: id, action: z.enum(["status", "pair", "revoke"]) }),
  "skills.manage": z.discriminatedUnion("action", [
    z.object({ action: z.literal("list") }),
    z.object({ action: z.literal("install"), target: z.enum(["agents", "claude", "gemini"]), text: z.string().max(65536) }),
    z.object({ action: z.literal("remove"), target: z.enum(["agents", "claude", "gemini"]), name: z.string().max(64) }),
  ]),
  "settings.get": z.object({}),
  "settings.update": z.object({
    enabledProviders: z.array(z.string().min(1).max(64)).max(32).nullable().optional(),
    defaultModelId: z.string().min(1).max(256).nullable().optional(),
    mobileModel: z.object({ providerId: z.string().min(1).max(64), model: z.string().min(1).max(256) }).nullable().optional(),
    defaultProviderId: z.string().min(1).max(64).nullable().optional(),
    defaultMode: mode.optional(),
    defaultEffort: effort.optional(),
    scratchDir: z.string().min(1).max(4096).nullable().optional(),
    shareContext: z.boolean().optional(),
    replySuggestions: z.boolean().optional(),
    autoCompact: z.boolean().optional(),
    crossProvider: z.boolean().optional(),
    modelRules: z.array(z.object({ providerId: z.string().min(1).max(64), allow: z.array(z.string().trim().min(1).max(64)).max(32) })).max(32).optional(),
    favoriteModels: z.array(z.object({ providerId: z.string().min(1).max(64), model: z.string().max(200) })).max(100).optional(),
    bakus: z.boolean().optional(),
    prompts: z.array(z.object({ id, name: z.string().trim().min(1).max(PROMPT_NAME_MAX), text: z.string().min(1).max(PROMPT_TEXT_MAX) })).max(100).optional(),
  }),
  /** The threads T3 Code left on the daemon's machine. */
  "t3.status": z.object({}),
  /** Brings in those that are not here yet. T3 Code's files are only read. */
  "t3.import": z.object({}),
  /**
   * `stored`: the quotas as they were last read, without asking any agent.
   * `refresh`: re-read the quotas now (free calls only, unless `providerId` asks for a paid check).
   * `timeZone`: as in `usage.report`, the daemon's by default.
   */
  "usage.list": z.object({ stored: z.boolean().optional(), refresh: z.boolean().optional(), providerId: z.string().min(1).max(64).optional(), timeZone: timeZone.optional() }),
  "usage.report": z.object({ period: z.enum(["24h", "7d", "30d", "90d", "all"]), timeZone }),
  /** The report as apps up to 0.5.0 ask for it. */
  "usage.models": z.object({ period: z.enum(["7d", "30d", "all"]) }),
  "mcp.list": z.object({}),
  "mcp.add": z.object({ name: z.string().min(1).max(80), transport: mcpTransport, enabled: z.boolean().default(true) }),
  "mcp.update": z.object({ serverId: id, enabled: z.boolean().optional(), name: z.string().min(1).max(80).optional(), transport: mcpTransport.optional() }),
  "mcp.remove": z.object({ serverId: id }),
  "mcp.connect": z.object({ serverId: id }),
  "mcp.tools": z.object({ serverId: id.optional() }),
  "mcp.callTool": z.object({ serverId: id, name: z.string().min(1), arguments: z.record(z.string(), z.unknown()).optional() }),
  /** Of one thread, or all of them; the last changed first. */
  "artifacts.list": z.object({ threadId: id.optional() }),
  /** One version with its content, the latest by default. */
  "artifacts.get": z.object({ artifactId: id, version: z.number().int().min(1).optional() }),
  "artifacts.versions": z.object({ artifactId: id }),
  "artifacts.rename": z.object({ artifactId: id, title: z.string().trim().min(1).max(ARTIFACT_TITLE_MAX) }),
  /** Makes an older version the latest again, as a new one. */
  "artifacts.restore": z.object({ artifactId: id, version: z.number().int().min(1) }),
  "artifacts.delete": z.object({ artifactId: id }),
  "bakus.list": z.object({}),
  "bakus.create": z.object({
    name: z.string().trim().min(1).max(40),
    look: bakuLook,
    job: z.string().max(8000),
    trust: z.enum(["careful", "free"]),
    windowed: z.boolean().optional(),
    /** Omitted: the default agent of the settings, with its default model. */
    providerId: z.string().min(1).max(64).optional(),
    model: z.string().max(200).nullable().optional(),
    effort: effort.optional(),
  }),
  "bakus.update": z.object({
    bakuId: id,
    name: z.string().trim().min(1).max(40).optional(),
    look: bakuLook.optional(),
    job: z.string().max(8000).optional(),
    trust: z.enum(["careful", "free"]).optional(),
    windowed: z.boolean().optional(),
  }),
  /** Deletes the Baku with its conversation, notes, routines, files and browser profile. */
  "bakus.delete": z.object({ bakuId: id }),
  /** Empties the conversation. Notes, routines, files and sign-ins stay. */
  "bakus.clear": z.object({ bakuId: id }),
  /** Last picture of its screen, as a data URL. */
  "bakus.shot": z.object({ bakuId: id }),
  /** Starts or stops the `baku.frame` and `baku.pointer` events on this connection. */
  "bakus.watch": z.object({ bakuId: id, on: z.boolean() }),
  /** Takes the mouse and keyboard, or gives them back. */
  "bakus.hold": z.object({ bakuId: id, holder: z.enum(["baku", "user"]) }),
  "bakus.input": z.object({ bakuId: id, input: bakuInput }),
  /** Address bar and buttons above the screen. */
  "bakus.go": z.object({ bakuId: id, to: z.union([z.enum(["back", "forward", "reload"]), z.object({ url: webUrl })]) }),
  "bakus.tab": z.object({ bakuId: id, tabId: id, action: z.enum(["show", "close"]) }),
  "bakus.dialog": z.object({ bakuId: id, accept: z.boolean(), text: z.string().max(2000).optional() }),
  /** Closes the browser. It comes back by itself when the Baku needs it. */
  "bakus.sleep": z.object({ bakuId: id }),
  /** Opens the Baku's profile in an ordinary window, to sign in by hand; `false` closes that window. */
  "bakus.signIn": z.object({ bakuId: id, open: z.boolean(), url: webUrl.optional() }),
  /** Deletes the browser profile: every site forgets the Baku. */
  "bakus.forgetSites": z.object({ bakuId: id }),
  "bakus.allowed": z.object({ bakuId: id }),
  /** Asks again about this on this site. */
  "bakus.disallow": z.object({ bakuId: id, kind: z.enum(["send", "publish", "delete", "sign", "upload"]), site: z.string().min(1).max(300) }),
  "bakus.notes": z.object({ bakuId: id }),
  /** Without `noteId`: a new note. */
  "bakus.saveNote": z.object({ bakuId: id, noteId: id.optional(), text: z.string().trim().min(1).max(2000) }),
  "bakus.deleteNote": z.object({ bakuId: id, noteId: id }),
  "bakus.routines": z.object({ bakuId: id }),
  /** Without `routineId`: a new routine. */
  "bakus.saveRoutine": z.object({
    bakuId: id,
    routineId: id.optional(),
    title: z.string().trim().min(1).max(80),
    prompt: z.string().trim().min(1).max(8000),
    trigger: routineTrigger,
    enabled: z.boolean(),
  }),
  "bakus.deleteRoutine": z.object({ bakuId: id, routineId: id }),
  /** Runs a routine now; its schedule does not change. */
  "bakus.runRoutine": z.object({ bakuId: id, routineId: id }),
} as const;

export type RpcMethod = keyof typeof rpcParamSchemas;
export type RpcParams<M extends RpcMethod> = z.input<(typeof rpcParamSchemas)[M]>;

export interface BakuList {
  bakus: Baku[];
  states: BakuState[];
  /** Browser the Bakus use ("Google Chrome"); null: none found on the daemon's machine. */
  browser: string | null;
}

/** A file sent with a message that goes back to the composer. */
export type ReturnedFile = z.infer<typeof attachmentInput> & { size: number };

/** Result of a send: turn started right away, or message queued. */
export type SendResult =
  | { status: "started"; turnId: string; messageId: string }
  | { status: "queued"; queueId: string; turnId: string; position: number };

export interface T3Status {
  threads: number;
  /** Those already in Yume. */
  imported: number;
}

export interface T3Import {
  imported: number;
  failed: number;
}

/** "nothing": too little said so far to be worth a summary. */
export type CompactOutcome = "done" | "nothing" | "cancelled";

export interface RpcResults {
  "daemon.info": DaemonInfo;
  "providers.list": ProviderInfo[];
  "projects.list": Project[];
  "projects.create": Project;
  "projects.update": Project;
  "projects.delete": { ok: true };
  "projects.git": { isRepo: boolean };
  "threads.list": Thread[];
  "threads.create": Thread;
  "threads.update": Thread;
  "threads.agentNote": { text: string | null };
  "threads.settle": Thread;
  /** `left`: folders that stay on the disk, as Yume could not tell that they are the thread's, and the branch that stays with them. */
  "threads.delete": { ok: true; left?: string[] };
  "threads.messages": Message[];
  "threads.search": MessageHit[];
  /** The removed message, for the composer. `attachments`: absent from an older daemon. */
  "threads.rewind": { text: string; design?: DesignKind; attachments?: ReturnedFile[]; restored: boolean };
  "threads.draft": { text: string; design?: DesignKind; attachments: ReturnedFile[] };
  "threads.checkpoints": string[];
  "threads.subscribe": { ok: true };
  "threads.unsubscribe": { ok: true };
  "threads.send": SendResult;
  "threads.receipt": SendResult | null;
  "threads.queue": QueuedMessage[];
  "threads.dequeue": { ok: boolean; attachments?: ReturnedFile[] };
  "threads.promote": { ok: boolean };
  "threads.interrupt": { ok: boolean };
  "threads.compact": { outcome: CompactOutcome };
  "threads.usage": ThreadUsage;
  "threads.failure": { error: string | null };
  "approvals.respond": { ok: boolean };
  "approvals.list": PendingApproval[];
  "approvals.allowed": string[];
  "approvals.askAgain": { ok: true };
  "git.status": GitStatus;
  "git.log": GitLogEntry[];
  "git.commitFiles": GitFileChange[];
  "git.commitDiff": GitDiff;
  "git.diff": GitDiff;
  "git.discard": { ok: true };
  "git.discardAll": { ok: true };
  "git.commit": { commit: string; files: number };
  /** Older daemons may omit the reviewed tips or the file list. */
  "git.branch": { ahead: number; base: string; branch: string; files?: GitFileChange[]; head?: string; baseHead?: string };
  "git.overview": GitOverview;
  "git.pullRequestStatus": PullRequestReport;
  "git.merge": { base: string; commits: number };
  "github.yumeStar": boolean;
  "git.pullRequest": { url: string; created: boolean };
  "files.open": { ok: true };
  "files.reveal": { ok: true };
  "files.openInEditor": { ok: true };
  "files.list": FileListing;
  "files.find": FileEntry[];
  "files.view": FileView;
  "files.system": { ok: true };
  "files.read": FilePreview;
  "attachments.read": FilePreview;
  "browser.probe": PageProbe;
  "compare.list": Comparison[];
  "compare.start": Comparison;
  "compare.rename": Comparison;
  "compare.changes": ContenderChanges[];
  "compare.diff": GitDiff;
  "compare.keep": { base: string; commits: number };
  "compare.settle": { left: WorktreeLeft[] };
  "terminal.list": TerminalSummary[];
  "terminal.open": TerminalSession;
  "terminal.input": { ok: true };
  "terminal.resize": { ok: true };
  "terminal.close": { ok: true };
  "pairing.start": PairingOffer;
  "devices.list": Device[];
  "devices.remove": { ok: true };
  "devices.push": { ok: true };
  "remote.addresses": RemoteAddress[];
  "remote.tailnetHost": string | null;
  "tunnel.status": TunnelStatus;
  "tunnel.start": TunnelStatus;
  "tunnel.stop": TunnelStatus;
  "gateway.task": { origin: string; code: string | null } | null;
  "skills.manage": { target: "agents" | "claude" | "gemini"; name: string }[];
  "settings.get": Settings;
  "settings.update": Settings;
  "t3.status": T3Status | null;
  "t3.import": T3Import;
  "usage.list": ProviderUsage[];
  "usage.report": UsageReport;
  "usage.models": UsageTotals;
  "mcp.list": McpServerInfo[];
  "mcp.add": McpServerInfo;
  "mcp.update": McpServerInfo;
  "mcp.remove": { ok: true };
  "mcp.connect": McpServerInfo;
  "mcp.tools": McpToolInfo[];
  "mcp.callTool": { content: unknown; isError: boolean };
  "artifacts.list": Artifact[];
  "artifacts.get": { artifact: Artifact; version: ArtifactVersion };
  "artifacts.versions": ArtifactVersionInfo[];
  "artifacts.rename": Artifact;
  "artifacts.restore": Artifact;
  "artifacts.delete": { ok: true };
  "bakus.list": BakuList;
  "bakus.create": Baku;
  "bakus.update": Baku;
  "bakus.delete": { ok: true };
  "bakus.clear": { ok: true };
  "bakus.shot": { image: string | null };
  "bakus.watch": BakuState;
  "bakus.hold": BakuState;
  "bakus.input": { ok: true };
  "bakus.go": { ok: true };
  "bakus.tab": { ok: true };
  "bakus.dialog": { ok: true };
  "bakus.sleep": { ok: true };
  "bakus.signIn": BakuState;
  "bakus.forgetSites": { ok: true };
  "bakus.allowed": BakuAllowed[];
  "bakus.disallow": BakuAllowed[];
  "bakus.notes": BakuNote[];
  "bakus.saveNote": BakuNote;
  "bakus.deleteNote": { ok: true };
  "bakus.routines": BakuRoutine[];
  "bakus.saveRoutine": BakuRoutine;
  "bakus.deleteRoutine": { ok: true };
  "bakus.runRoutine": { ok: true };
}

export type RpcResult<M extends RpcMethod> = RpcResults[M];

/* ------------------------------------------------------------------ */
/* Trames WebSocket                                                    */
/* ------------------------------------------------------------------ */

/** First frame from the client: the daemon has to prove that it knows the token. */
export interface ChallengeFrame {
  t: "challenge";
  nonce: string;
  /** A paired phone: both sides sign with its own key instead of the token. */
  device?: string;
}

/** Answer to a challenge: `proof` signs "daemon:<nonce of the client>", and `nonce` is for the client to sign. */
export interface ProofFrame {
  t: "proof";
  proof: string;
  nonce: string;
}

/** Signs the client in: `proof` signs "client:<its nonce>:<nonce of the daemon>". Older clients send the token itself. */
export interface AuthFrame {
  t: "auth";
  proof?: string;
  token?: string;
  client: string;
  protocol: number;
}

export interface RequestFrame<M extends RpcMethod = RpcMethod> {
  t: "req";
  id: number;
  method: M;
  params: RpcParams<M>;
}

export type ClientFrame = ChallengeFrame | AuthFrame | RequestFrame;

export interface HelloFrame {
  t: "hello";
  daemon: DaemonInfo;
  protocol: number;
}

export type RpcErrorCode = "bad_request" | "not_found" | "unauthorized" | "conflict" | "provider_error" | "internal";

export interface ResponseFrame {
  t: "res";
  id: number;
  ok: boolean;
  result?: unknown;
  error?: { code: RpcErrorCode; message: string };
}

export interface EventFrame {
  t: "evt";
  event: DaemonEvent;
}

export type ServerFrame = ProofFrame | HelloFrame | ResponseFrame | EventFrame;
