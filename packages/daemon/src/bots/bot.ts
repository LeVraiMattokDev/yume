import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import type { BotChat, BotState, DaemonEvent, MessagePart, Thread } from "@yume/protocol";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { Store } from "../store.ts";
import type { ThreadService } from "../threads.ts";
import { RpcError, type AttachmentInput, type EventBus, type TurnRunner } from "../turns.ts";
import { chunkText, markdownToHtml, TelegramApi, TelegramError, type InlineButton, type TgCallbackQuery, type TgMessage, type TgUpdate } from "./telegram.ts";

const KEY = "bot";
const PAIRING_MS = 10 * 60_000;
const POLL_SECONDS = 50;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Notifications a reply can still be routed from. */
const MAX_NOTES = 200;
/** Threads the bot made, kept for their instructions after a restart. */
const MAX_OWN = 50;

/** What the agent reads before each message from Telegram. */
export const BOT_INSTRUCTIONS =
  "You are talking with the user through Telegram, via Yume's bot: keep replies short and plain, they are read on a phone. " +
  "When the user asks about their other work, Yume's MCP tools (server yume) list, start and follow their threads and projects.";

const COMMANDS = [
  { command: "new", description: "Start a new conversation" },
  { command: "threads", description: "Pick the thread to write to" },
  { command: "stop", description: "Stop the running turn" },
  { command: "help", description: "What this bot does" },
];

const HELP = [
  "Write to talk to your agent. Photos and files go along.",
  "Reply to a notification to write to that thread.",
  "",
  "/new  start a new conversation",
  "/threads  pick the thread to write to",
  "/stop  stop the running turn",
].join("\n");

interface Saved {
  token: string | null;
  username: string | null;
  providerId: string | null;
  model: string | null;
  projectId: string | null;
  notify: boolean;
  chats: BotChat[];
  /** Next Telegram update to read. */
  offset: number;
  own: string[];
}

const DEFAULTS: Saved = { token: null, username: null, providerId: null, model: null, projectId: null, notify: true, chats: [], offset: 0, own: [] };

export interface BotDeps {
  store: Store;
  turns: TurnRunner;
  threads: ThreadService;
  bus: EventBus;
  providers: ProviderRegistry;
  fetch?: typeof fetch;
  apiBase?: string;
  /** First wait after a failed poll, doubled up to a minute. */
  retryMs?: number;
}

export interface BotUpdate {
  token?: string | null;
  providerId?: string | null;
  model?: string | null;
  projectId?: string | null;
  notify?: boolean;
}

interface ApprovalCard {
  threadId: string;
  text: string;
  sent: { chatId: string; messageId: number }[];
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });
const excerpt = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s);

/**
 * Yume's own bot, an alternative to remote assistants such as Grok Bot: a Telegram bot the daemon
 * runs itself, by long polling, so it needs no public address. Paired chats talk to one of the
 * user's agents in a Yume thread, answer approvals with buttons, and hear when other threads finish.
 */
export class BotService {
  private status: BotState["status"] = "off";
  private error: string | null = null;
  private pairing: BotState["pairing"] = null;
  private pairingTimer: NodeJS.Timeout | null = null;
  private api: TelegramApi | null = null;
  private loop: AbortController | null = null;
  private readonly approvals = new Map<string, ApprovalCard>();
  private readonly typing = new Map<string, NodeJS.Timeout>();
  /** Sent notification ("chat:message") → its thread, so a reply goes there. */
  private readonly notes = new Map<string, string>();

  constructor(private readonly deps: BotDeps) {
    deps.bus.on("event", (e) => {
      try {
        this.onEvent(e);
      } catch (err) {
        console.error("[bot]", err);
      }
    });
  }

  private saved(): Saved {
    return { ...DEFAULTS, ...(this.deps.store.getSetting<Partial<Saved>>(KEY) ?? {}) };
  }

  private save(patch: Partial<Saved>) {
    this.deps.store.setSetting(KEY, { ...this.saved(), ...patch });
  }

  state(): BotState {
    const s = this.saved();
    if (this.pairing && Date.now() >= this.pairing.expiresAt) this.pairing = null;
    return {
      configured: !!s.token,
      username: s.username,
      status: this.status,
      error: this.error,
      providerId: s.providerId,
      model: s.model,
      projectId: s.projectId,
      notify: s.notify,
      chats: s.chats,
      pairing: this.pairing,
    };
  }

  private publish() {
    this.deps.bus.publish({ type: "bot.updated", bot: this.state() });
  }

  private setStatus(status: BotState["status"], error: string | null) {
    if (this.status === status && this.error === error) return;
    this.status = status;
    this.error = error;
    this.publish();
  }

  start() {
    const s = this.saved();
    for (const id of s.own) this.deps.turns.setInstructions(id, BOT_INSTRUCTIONS);
    if (s.token) this.connect(s.token);
  }

  stop() {
    this.loop?.abort();
    this.loop = null;
    this.api = null;
    for (const t of this.typing.values()) clearInterval(t);
    this.typing.clear();
  }

  private newApi(token: string) {
    return new TelegramApi(token, this.deps.fetch, this.deps.apiBase);
  }

  async update(patch: BotUpdate): Promise<BotState> {
    const { providers, store } = this.deps;
    const before = this.saved();
    if (patch.providerId && !providers.get(patch.providerId)) throw new RpcError("bad_request", `Unknown provider: ${patch.providerId}`);
    if (patch.projectId && !store.getProject(patch.projectId)) throw new RpcError("not_found", "Project not found");

    if (patch.token === null) {
      this.stop();
      this.clearPairing();
      this.save({ token: null, username: null, chats: [], offset: 0 });
      this.status = "off";
      this.error = null;
    } else if (patch.token && patch.token !== before.token) {
      let username: string | null;
      try {
        username = (await this.newApi(patch.token).getMe()).username ?? null;
      } catch (err) {
        const code = err instanceof TelegramError ? err.code : 0;
        throw new RpcError("bad_request", code === 401 || code === 404 ? "Telegram refused this token" : errorText(err));
      }
      // Another bot: its chats and its place in the update stream start over.
      this.clearPairing();
      this.save({ token: patch.token, username, chats: [], offset: 0 });
      this.connect(patch.token);
    }

    const next: Partial<Saved> = {};
    if (patch.providerId !== undefined) {
      next.providerId = patch.providerId;
      if (patch.providerId !== before.providerId && patch.model === undefined) next.model = null;
    }
    if (patch.model !== undefined) next.model = patch.model;
    if (patch.projectId !== undefined) next.projectId = patch.projectId;
    if (patch.notify !== undefined) next.notify = patch.notify;
    const moved = (["providerId", "model", "projectId"] as const).some((k) => k in next && next[k] !== before[k]);
    // Another agent or project: each chat's next message starts a new conversation with it.
    if (moved) next.chats = this.saved().chats.map((c) => ({ ...c, threadId: null }));
    if (Object.keys(next).length) this.save(next);
    this.publish();
    return this.state();
  }

  pair(): BotState {
    const s = this.saved();
    if (!s.token || !s.username) throw new RpcError("bad_request", "Add the bot's token first");
    const code = randomBytes(6).toString("base64url").replace(/[-_]/g, "x").toLowerCase();
    this.clearPairing();
    this.pairing = { code, link: `https://t.me/${s.username}?start=${code}`, expiresAt: Date.now() + PAIRING_MS };
    this.pairingTimer = setTimeout(() => {
      this.pairing = null;
      this.publish();
    }, PAIRING_MS);
    this.pairingTimer.unref?.();
    this.publish();
    return this.state();
  }

  unpair(chatId: string): BotState {
    this.save({ chats: this.saved().chats.filter((c) => c.id !== chatId) });
    this.publish();
    return this.state();
  }

  private clearPairing() {
    if (this.pairingTimer) clearTimeout(this.pairingTimer);
    this.pairingTimer = null;
    this.pairing = null;
  }

  /* Polling */

  private connect(token: string) {
    this.stop();
    const ctrl = new AbortController();
    const api = this.newApi(token);
    this.loop = ctrl;
    this.api = api;
    this.setStatus("connecting", null);
    void this.poll(api, ctrl.signal);
  }

  private async poll(api: TelegramApi, signal: AbortSignal) {
    const first = this.deps.retryMs ?? 3000;
    let delay = first;
    let ready = false;
    while (!signal.aborted) {
      try {
        if (!ready) {
          const me = await api.getMe();
          if (signal.aborted) return;
          if (me.username && me.username !== this.saved().username) this.save({ username: me.username });
          await api.setCommands(COMMANDS).catch(() => undefined);
          ready = true;
        }
        const updates = await api.getUpdates(this.saved().offset, POLL_SECONDS, signal);
        if (signal.aborted) return;
        this.setStatus("online", null);
        delay = first;
        for (const u of updates) {
          this.save({ offset: u.update_id + 1 });
          await this.handle(api, u).catch((err: unknown) => console.error("[bot] update", err));
        }
      } catch (err) {
        if (signal.aborted) return;
        const code = err instanceof TelegramError ? err.code : 0;
        if (code === 401 || code === 404) {
          this.setStatus("error", "Telegram refused the token");
          return;
        }
        this.setStatus("error", code === 409 ? "Another program reads this bot's messages" : errorText(err));
        await sleep(delay, signal);
        delay = Math.min(delay * 2, 60_000);
      }
    }
  }

  private async handle(api: TelegramApi, u: TgUpdate) {
    if (u.callback_query) return this.onCallback(api, u.callback_query);
    const m = u.message;
    if (!m?.from || m.from.is_bot || m.chat.type !== "private") return;
    const chatId = String(m.chat.id);
    const text = (m.text ?? m.caption ?? "").trim();
    const chat = this.saved().chats.find((c) => c.id === chatId);
    if (!chat) return this.tryPair(api, m, chatId, text);

    const command = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);
    switch (command?.[1]?.toLowerCase()) {
      case "start":
      case "help":
        await api.sendMessage(chatId, HELP);
        return;
      case "new":
        this.setChatThread(chatId, null);
        await api.sendMessage(chatId, "New conversation.");
        return;
      case "stop": {
        const stopped = chat.threadId ? this.deps.turns.interrupt(chat.threadId) : false;
        await api.sendMessage(chatId, stopped ? "Stopped." : "Nothing is running.");
        return;
      }
      case "threads":
        await this.listThreads(api, chat);
        return;
    }

    if (m.voice || m.audio || m.video || m.sticker) {
      await api.sendMessage(chatId, "Send text, photos or files.");
      return;
    }
    let attachments: AttachmentInput[];
    try {
      attachments = await this.attachmentsOf(api, m);
    } catch (err) {
      await api.sendMessage(chatId, errorText(err));
      return;
    }
    if (!text && !attachments.length) return;

    const target = m.reply_to_message ? this.notes.get(`${chatId}:${m.reply_to_message.message_id}`) : undefined;
    try {
      const threadId = target && this.liveThread(target) ? target : await this.threadFor(chat);
      const result = this.deps.turns.submit(threadId, text, attachments, "auto");
      if (target) this.watchFor(threadId, chatId);
      if (result.status === "queued") await api.sendMessage(chatId, `Queued (${result.position}).`);
    } catch (err) {
      await api.sendMessage(chatId, `Could not send: ${errorText(err)}`);
    }
  }

  private async tryPair(api: TelegramApi, m: TgMessage, chatId: string, text: string) {
    const code = text.replace(/^\/start(?:@\w+)?\s*/i, "").trim().toLowerCase();
    const pairing = this.pairing;
    if (!pairing || !code || code !== pairing.code || Date.now() >= pairing.expiresAt) {
      await api.sendMessage(chatId, "This bot is private. Pair it from Yume: Settings, Bot.");
      return;
    }
    const from = m.from!;
    const name = [from.first_name, from.last_name].filter(Boolean).join(" ") || from.username || chatId;
    this.save({ chats: [...this.saved().chats, { id: chatId, name, threadId: null }] });
    this.clearPairing();
    this.publish();
    await api.sendMessage(chatId, `Paired with Yume on ${hostname()}. Write to talk to ${this.agentName()}.\n\n${HELP}`);
  }

  private agentName() {
    const { providerId, model } = this.saved();
    const adapter = this.deps.providers.get(providerId ?? "") ?? null;
    const label = adapter?.descriptor.label ?? "your default agent";
    return model ? `${label} (${model})` : label;
  }

  private async attachmentsOf(api: TelegramApi, m: TgMessage): Promise<AttachmentInput[]> {
    const file = m.photo?.length
      ? { id: m.photo.at(-1)!.file_id, size: m.photo.at(-1)!.file_size, name: `photo-${m.message_id}.jpg`, mime: "image/jpeg" }
      : m.document
        ? { id: m.document.file_id, size: m.document.file_size, name: m.document.file_name ?? `file-${m.message_id}`, mime: m.document.mime_type ?? "application/octet-stream" }
        : null;
    if (!file) return [];
    if ((file.size ?? 0) > MAX_FILE_BYTES) throw new Error("File too large (10 MB max).");
    const bytes = await api.download(file.id);
    if (bytes.length > MAX_FILE_BYTES) throw new Error("File too large (10 MB max).");
    return [{ name: file.name, mime: file.mime, dataBase64: bytes.toString("base64") }];
  }

  private liveThread(threadId: string): Thread | null {
    const thread = this.deps.store.getThread(threadId);
    return thread && !thread.archivedAt ? thread : null;
  }

  /** The chat's thread, or a new one with the bot's agent and project. */
  private async threadFor(chat: BotChat): Promise<string> {
    if (chat.threadId && this.liveThread(chat.threadId)) return chat.threadId;
    const s = this.saved();
    const thread = await this.deps.threads.create({
      projectId: s.projectId && this.deps.store.getProject(s.projectId) ? s.projectId : undefined,
      providerId: s.providerId ?? undefined,
      model: s.model ?? undefined,
    });
    this.deps.turns.setInstructions(thread.id, BOT_INSTRUCTIONS);
    this.save({ own: [thread.id, ...this.saved().own].slice(0, MAX_OWN) });
    this.setChatThread(chat.id, thread.id);
    return thread.id;
  }

  private setChatThread(chatId: string, threadId: string | null) {
    this.save({ chats: this.saved().chats.map((c) => (c.id === chatId ? { ...c, threadId } : c)) });
    this.publish();
  }

  private async listThreads(api: TelegramApi, chat: BotChat) {
    const threads = this.deps.store
      .listThreads()
      .filter((t) => !t.parentThreadId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8);
    if (!threads.length) {
      await api.sendMessage(chat.id, "No threads yet.");
      return;
    }
    const buttons = threads.map((t): InlineButton[] => [
      { text: `${t.id === chat.threadId ? "✓ " : ""}${excerpt(t.title, 40)} · ${t.status}`, callback_data: `use|${t.id}` },
    ]);
    await api.sendMessage(chat.id, "Write to:", { buttons });
  }

  private async onCallback(api: TelegramApi, q: TgCallbackQuery) {
    const chatId = String(q.message?.chat.id ?? q.from.id);
    if (!this.saved().chats.some((c) => c.id === chatId && c.id === String(q.from.id))) {
      await api.answerCallback(q.id, "Not paired");
      return;
    }
    const [kind, id, choice] = (q.data ?? "").split("|");
    if (kind === "use" && id) {
      const thread = this.liveThread(id);
      if (!thread) {
        await api.answerCallback(q.id, "Thread gone");
        return;
      }
      this.setChatThread(chatId, id);
      await api.answerCallback(q.id);
      await api.sendMessage(chatId, `Writing to: ${thread.title}`);
      return;
    }
    if (kind === "apr" && id) {
      const card = this.approvals.get(id);
      const decision = choice === "deny" ? "deny" : "allow";
      const ok = card ? this.deps.turns.respondApproval(card.threadId, id, decision, choice === "always") : false;
      await api.answerCallback(q.id, ok ? (decision === "allow" ? "Allowed" : "Denied") : "Already answered");
      return;
    }
    await api.answerCallback(q.id);
  }

  /* Events from the daemon */

  /** Chats that own this thread: they wrote to it, or it is a sub-thread of theirs. */
  private ownersOf(thread: Thread): BotChat[] {
    return this.saved().chats.filter((c) => c.threadId && (c.threadId === thread.id || c.threadId === thread.parentThreadId));
  }

  private onEvent(e: DaemonEvent) {
    const api = this.api;
    if (!api) return;
    switch (e.type) {
      case "turn.started": {
        const thread = this.deps.store.getThread(e.threadId);
        const chats = thread ? this.saved().chats.filter((c) => c.threadId === thread.id) : [];
        for (const c of chats) this.watchFor(e.threadId, c.id);
        return;
      }
      case "turn.completed":
      case "turn.failed":
        this.onTurnEnd(api, e.threadId, e.turnId, e.type === "turn.failed" ? e.error : null);
        return;
      case "message.part":
        if (e.part.kind === "approval") this.onApproval(api, e.threadId, e.part);
        return;
      case "thread.deleted":
        for (const c of this.saved().chats) if (c.threadId === e.threadId) this.setChatThread(c.id, null);
        return;
    }
  }

  /** Telegram's "typing…" while the turn runs, for a chat that is waiting on it. */
  private watchFor(threadId: string, chatId: string) {
    const key = `${threadId}:${chatId}`;
    if (this.typing.has(key)) return;
    const ping = () => void this.api?.typing(chatId).catch(() => undefined);
    ping();
    const timer = setInterval(ping, 4500);
    timer.unref?.();
    this.typing.set(key, timer);
  }

  private onTurnEnd(api: TelegramApi, threadId: string, turnId: string, error: string | null) {
    const thread = this.deps.store.getThread(threadId);
    if (!thread) return;
    const waiting = [...this.typing.keys()].filter((k) => k.startsWith(`${threadId}:`)).map((k) => k.slice(threadId.length + 1));
    for (const chatId of waiting) {
      clearInterval(this.typing.get(`${threadId}:${chatId}`));
      this.typing.delete(`${threadId}:${chatId}`);
    }
    const reply = this.replyOf(threadId, turnId);
    for (const chatId of waiting) {
      void this.sendLong(api, chatId, error ? `Failed: ${error}` : reply || "Done.", threadId);
    }
    const s = this.saved();
    if (!s.notify || thread.parentThreadId) return;
    for (const c of s.chats) {
      if (waiting.includes(c.id)) continue;
      const body = error ? `Failed: ${thread.title}\n\n${excerpt(error, 300)}` : `Done: ${thread.title}${reply ? `\n\n${excerpt(reply, 300)}` : ""}`;
      void this.sendNote(api, c.id, body, threadId);
    }
  }

  /** The text the agent wrote in this turn, without its tools. */
  private replyOf(threadId: string, turnId: string): string {
    return this.deps.store
      .listMessages(threadId)
      .filter((m) => m.role === "assistant" && m.turnId === turnId)
      .flatMap((m) => m.parts)
      .filter((p): p is Extract<MessagePart, { kind: "text" }> => p.kind === "text")
      .map((p) => p.text.trim())
      .filter(Boolean)
      .join("\n\n");
  }

  private onApproval(api: TelegramApi, threadId: string, part: Extract<MessagePart, { kind: "approval" }>) {
    const known = this.approvals.get(part.requestId);
    if (part.status !== "pending") {
      if (!known) return;
      this.approvals.delete(part.requestId);
      const outcome = part.status === "allowed" ? "Allowed" : part.status === "denied" ? "Denied" : "Expired";
      for (const s of known.sent) void api.editMessage(s.chatId, s.messageId, `${known.text}\n\n${outcome}`).catch(() => undefined);
      return;
    }
    if (known) return;
    const thread = this.deps.store.getThread(threadId);
    if (!thread) return;
    const s = this.saved();
    const owners = this.ownersOf(thread);
    const chats = s.notify ? s.chats : owners;
    if (!chats.length) return;
    const card: ApprovalCard = { threadId, text: `${thread.title}\n\nAllow ${part.title}?`, sent: [] };
    this.approvals.set(part.requestId, card);
    const buttons: InlineButton[][] = [
      [
        { text: "Allow", callback_data: `apr|${part.requestId}|allow` },
        { text: "Deny", callback_data: `apr|${part.requestId}|deny` },
      ],
      [{ text: "Always allow in this thread", callback_data: `apr|${part.requestId}|always` }],
    ];
    for (const c of chats) {
      void api
        .sendMessage(c.id, card.text, { buttons })
        .then((m) => {
          card.sent.push({ chatId: c.id, messageId: m.message_id });
          this.remember(c.id, m.message_id, threadId);
        })
        .catch((err: unknown) => console.error("[bot] approval", errorText(err)));
    }
  }

  private remember(chatId: string, messageId: number, threadId: string) {
    this.notes.set(`${chatId}:${messageId}`, threadId);
    if (this.notes.size > MAX_NOTES) this.notes.delete(this.notes.keys().next().value!);
  }

  private async sendNote(api: TelegramApi, chatId: string, text: string, threadId: string) {
    try {
      const m = await api.sendMessage(chatId, text);
      this.remember(chatId, m.message_id, threadId);
    } catch (err) {
      console.error("[bot] notify", errorText(err));
    }
  }

  /** A reply in Telegram HTML, cut to size; plain text when Telegram refuses the markup. */
  private async sendLong(api: TelegramApi, chatId: string, text: string, threadId: string) {
    for (const chunk of chunkText(text)) {
      try {
        let sent;
        try {
          sent = await api.sendMessage(chatId, markdownToHtml(chunk), { html: true });
        } catch (err) {
          if (!(err instanceof TelegramError) || err.code !== 400) throw err;
          sent = await api.sendMessage(chatId, chunk);
        }
        this.remember(chatId, sent.message_id, threadId);
      } catch (err) {
        console.error("[bot] reply", errorText(err));
        return;
      }
    }
  }
}
