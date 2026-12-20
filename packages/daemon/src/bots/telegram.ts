/**
 * The few Telegram Bot API calls Yume's bot needs, over fetch. Long polling only:
 * no webhook, so the daemon needs no public address.
 */

export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
}

export interface TgPhotoSize {
  file_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TgDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  text?: string;
  caption?: string;
  photo?: TgPhotoSize[];
  document?: TgDocument;
  voice?: unknown;
  audio?: unknown;
  video?: unknown;
  sticker?: unknown;
  reply_to_message?: { message_id: number };
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export interface InlineButton {
  text: string;
  callback_data: string;
}

export interface SendOptions {
  html?: boolean;
  buttons?: InlineButton[][];
}

/** A refusal from Telegram, with its HTTP-like code (401 bad token, 409 another poller...). */
export class TelegramError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** Longest text Telegram accepts in one message. */
export const MAX_TEXT = 4096;

export class TelegramApi {
  constructor(
    private readonly token: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly base = "https://api.telegram.org",
  ) {}

  async call<T>(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await this.fetcher(`${this.base}/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new TelegramError(0, "Telegram is out of reach");
    }
    const data = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string; error_code?: number } | null;
    if (!data?.ok) throw new TelegramError(data?.error_code ?? res.status, data?.description ?? `Telegram answered ${res.status}`);
    return data.result as T;
  }

  getMe() {
    return this.call<TgUser>("getMe");
  }

  getUpdates(offset: number, timeout: number, signal: AbortSignal) {
    return this.call<TgUpdate[]>("getUpdates", { offset, timeout, allowed_updates: ["message", "callback_query"] }, signal);
  }

  sendMessage(chatId: number | string, text: string, opts: SendOptions = {}) {
    return this.call<TgMessage>("sendMessage", {
      chat_id: chatId,
      text,
      ...(opts.html ? { parse_mode: "HTML" } : {}),
      link_preview_options: { is_disabled: true },
      ...(opts.buttons ? { reply_markup: { inline_keyboard: opts.buttons } } : {}),
    });
  }

  editMessage(chatId: number | string, messageId: number, text: string, opts: SendOptions = {}) {
    return this.call<unknown>("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...(opts.html ? { parse_mode: "HTML" } : {}),
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: opts.buttons ?? [] },
    });
  }

  answerCallback(id: string, text?: string) {
    return this.call<boolean>("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
  }

  typing(chatId: number | string) {
    return this.call<boolean>("sendChatAction", { chat_id: chatId, action: "typing" });
  }

  setCommands(commands: { command: string; description: string }[]) {
    return this.call<boolean>("setMyCommands", { commands });
  }

  /** Downloads a file the user sent (Telegram serves up to 20 MB to bots). */
  async download(fileId: string): Promise<Buffer> {
    const file = await this.call<{ file_path?: string }>("getFile", { file_id: fileId });
    if (!file.file_path) throw new TelegramError(400, "File not available");
    const res = await this.fetcher(`${this.base}/file/bot${this.token}/${file.file_path}`);
    if (!res.ok) throw new TelegramError(res.status, "File download failed");
    return Buffer.from(await res.arrayBuffer());
  }
}

/** Splits a long reply on paragraph, then line, then hard boundaries. */
export function chunkText(text: string, max = 3500): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf("\n\n");
    if (cut < max / 3) cut = window.lastIndexOf("\n");
    if (cut < max / 3) cut = window.lastIndexOf(" ");
    if (cut < max / 3) cut = max;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The agents' Markdown as Telegram HTML: code blocks, inline code, bold, italics, links and headings.
 * Anything else stays as written. The caller falls back to plain text if Telegram refuses it.
 */
export function markdownToHtml(md: string): string {
  const out: string[] = [];
  const fence = /```[^\n]*\n([\s\S]*?)(?:```|$)/g;
  let last = 0;
  for (let m = fence.exec(md); m; m = fence.exec(md)) {
    out.push(inline(md.slice(last, m.index)));
    out.push(`<pre>${escapeHtml(m[1]!.replace(/\n$/, ""))}</pre>`);
    last = fence.lastIndex;
  }
  out.push(inline(md.slice(last)));
  return out.join("");
}

function inline(text: string): string {
  const codes: string[] = [];
  let s = text.replace(/`([^`\n]+)`/g, (_, code: string) => {
    codes.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = escapeHtml(s);
  s = s.replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>");
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  s = s.replace(/(^|[^\w*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?!\w)/g, "$1<i>$2</i>");
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) => `<a href="${url.replace(/"/g, "&quot;")}">${label}</a>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!);
}
