import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { cx } from "@yume/ui";
import type { ExecutionMode } from "@yume/protocol";
import { getT, useT } from "../i18n/index.ts";
import { formatBytes } from "../lib/paths.ts";
import { interrupt, selectedModel, send, setEffort, setMode, setSelection, useApp, type OutgoingAttachment, type Selection } from "../state/store.ts";
import { EffortPicker } from "./EffortPicker.tsx";
import { IconClose, IconFile, IconPaperclip, IconSend, IconSteer, IconStop } from "./icons.tsx";
import { ModeSelect } from "./ModeSelect.tsx";
import { ModelPicker } from "./ModelPicker.tsx";

const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;

function readFile(file: File): Promise<OutgoingAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(getT().composer.readError));
    reader.onload = () => {
      const url = String(reader.result);
      resolve({
        name: file.name || "image.png",
        mime: file.type || "application/octet-stream",
        size: file.size,
        dataBase64: url.slice(url.indexOf(",") + 1),
        previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
      });
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Floating composer: a cloud resting on the paper (or on the sky on the home screen).
 * Two levels: the message first, then one quiet toolbar. Attach on the left, then what runs the
 * turn (agent and model, effort, mode), and send alone on the right. The toolbar follows the
 * composer's own width (container queries), so it stays on one line from about 320 px up.
 */
export function Composer({
  selection,
  mode,
  effort,
  running,
  placeholder,
  pickerOpen,
  autoFocus,
  hero = false,
}: {
  selection: Selection;
  mode: ExecutionMode;
  /** Reasoning effort; null: the agent's own setting. */
  effort: string | null;
  running: boolean;
  placeholder?: string;
  pickerOpen?: boolean;
  autoFocus?: boolean;
  /** Home screen: a taller field, and menus open downward where the sky leaves room. */
  hero?: boolean;
}) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const connected = useApp((s) => s.connection.state === "open");
  const prefer = hero ? "down" : "up";
  const [text, setText] = useState("");
  const [files, setFiles] = useState<OutgoingAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [text]);

  // Previews are released when the composer unmounts (removed files are released right away).
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl)), []);

  async function addFiles(list: FileList | File[]) {
    const incoming = [...list];
    if (!incoming.length) return;
    const tooBig = incoming.find((f) => f.size > MAX_BYTES);
    if (tooBig) {
      setError(t.composer.tooBig(tooBig.name));
      return;
    }
    if (files.length + incoming.length > MAX_FILES) {
      setError(t.composer.maxFiles(MAX_FILES));
      return;
    }
    try {
      const read = await Promise.all(incoming.map(readFile));
      setError(null);
      setFiles((prev) => [...prev, ...read]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  /** During a turn: "auto" queues the message, "steer" restarts the turn with it. */
  async function submit(delivery: "auto" | "steer" = "auto") {
    const value = text.trim();
    if ((!value && !files.length) || !connected || sending) return;
    setError(null);
    setSending(true);
    const sent = files;
    setText("");
    setFiles([]);
    try {
      await send(value, sent, delivery);
      sent.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    } catch (err) {
      setText(value);
      setFiles(sent);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit(running && (e.ctrlKey || e.metaKey) ? "steer" : "auto");
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = [...e.clipboardData.files];
    if (pasted.length) {
      e.preventDefault();
      void addFiles(pasted);
    }
  }

  const dragProps = {
    onDragOver: (e: DragEvent) => {
      if (e.dataTransfer.types.includes("Files")) {
        e.preventDefault();
        setDragging(true);
      }
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      void addFiles(e.dataTransfer.files);
    },
  };

  const canSend = (text.trim().length > 0 || files.length > 0) && connected && !sending;

  return (
    <div
      {...dragProps}
      className={cx(
        "@container/composer relative rounded-bubble bg-cloud-warm shadow-[var(--shadow-ink)] ring-1 transition-shadow focus-within:ring-2 focus-within:ring-sky/40",
        dragging ? "ring-2 ring-sky" : "ring-cloud-shade/70",
      )}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-1 z-10 grid place-items-center rounded-[calc(var(--radius-bubble)-4px)] border-2 border-dashed border-sky/50 bg-cloud-warm/90 text-sm font-medium text-sky-ink">
          {t.composer.dropFiles}
        </div>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-3 pt-3" aria-label={t.composer.attachments}>
          {files.map((f, i) => (
            <li key={i} className="group relative flex max-w-[220px] items-center gap-2 rounded-chip bg-cloud-line/80 py-1 pr-7 pl-1 text-xs text-ink">
              {f.previewUrl ? (
                <img src={f.previewUrl} alt="" className="size-8 shrink-0 rounded-chip object-cover" />
              ) : (
                <span className="grid size-8 shrink-0 place-items-center rounded-chip bg-cloud-warm text-ink-soft">
                  <IconFile width={16} height={16} />
                </span>
              )}
              <span className="min-w-0">
                <span className="block truncate font-medium">{f.name}</span>
                <span className="block text-2xs text-ink-mute">{formatBytes(f.size)}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
                  setFiles((prev) => prev.filter((_, j) => j !== i));
                }}
                className="absolute top-1/2 right-1 -translate-y-1/2 rounded-icon p-0.5 text-ink-mute hover:bg-cloud-shade hover:text-ink"
                aria-label={t.composer.removeFile(f.name)}
              >
                <IconClose width={14} height={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        rows={hero ? 2 : 1}
        autoFocus={autoFocus}
        placeholder={placeholder ?? t.composer.askAnything}
        aria-label={t.composer.message}
        className="block max-h-[260px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-base leading-relaxed text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
      />
      {error && <p className="px-4 pb-2 text-xs text-ember">{error}</p>}
      {/* One line from 320 px up, in every language. During a turn the toolbar is compact: the agent
          chip (locked, and named in the thread header) gives way below 448 px, Steer is an icon below
          576 px and the effort label waits for 672 px. Wrapping stays a last resort. */}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5 px-2.5 pb-2.5">
        <input ref={picker} type="file" multiple hidden onChange={(e) => (e.target.files && void addFiles(e.target.files), (e.target.value = ""))} />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className="yume-press grid size-8 shrink-0 place-items-center rounded-chip text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink disabled:opacity-60"
          aria-label={t.composer.attachFiles}
          title={t.composer.attach}
        >
          <IconPaperclip width={18} height={18} />
        </button>
        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-cloud-shade @max-xs/composer:hidden" />
        <div className="flex min-w-0 flex-auto items-center gap-1">
          <ModelPicker
            providers={providers}
            value={selection}
            onChange={(sel) => void setSelection(sel)}
            disabled={running || !connected}
            defaultOpen={pickerOpen}
            prefer={prefer}
            compact={running}
          />
          <EffortPicker
            value={effort}
            efforts={selectedModel(providers, selection)?.efforts}
            onChange={(e) => void setEffort(e)}
            disabled={!connected}
            prefer={prefer}
            compact={running}
          />
          <ModeSelect value={mode} onChange={(m) => void setMode(m)} disabled={!connected} prefer={prefer} />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {running && canSend && (
            <>
              <button
                type="button"
                onClick={() => void submit("steer")}
                className="yume-press flex h-8 min-w-8 shrink-0 items-center justify-center rounded-chip px-2 text-xs font-medium whitespace-nowrap text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink @xl/composer:px-2.5"
                aria-label={t.composer.steer}
                title={`${t.composer.steer} (Ctrl+Enter)`}
              >
                <IconSteer width={16} height={16} className="shrink-0 @xl/composer:hidden" />
                <span className="hidden @xl/composer:inline">{t.composer.steer}</span>
              </button>
              <button
                type="button"
                onClick={() => void submit("auto")}
                className="yume-press ml-1 grid size-9 shrink-0 place-items-center rounded-full bg-sky text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
                aria-label={t.composer.queue}
                title={`${t.composer.queue} (Enter)`}
              >
                <IconSend />
              </button>
            </>
          )}
          {running ? (
            <button
              type="button"
              onClick={() => void interrupt()}
              className="yume-press ml-1 grid size-9 shrink-0 place-items-center rounded-full bg-ink text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
              aria-label={t.composer.stop}
              title={`${t.composer.stop} (Esc)`}
            >
              <IconStop />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!canSend}
              className={cx(
                "yume-press ml-1 grid size-9 shrink-0 place-items-center rounded-full transition-all",
                canSend ? "bg-sky text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px" : "bg-cloud-line text-ink-mute",
              )}
              aria-label={t.composer.send}
              title={`${t.composer.send} (Enter)`}
            >
              <IconSend />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
