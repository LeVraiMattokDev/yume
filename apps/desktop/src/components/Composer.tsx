import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { cx } from "@yume/ui";
import type { ExecutionMode } from "@yume/protocol";
import { formatBytes } from "../lib/paths.ts";
import { interrupt, send, setMode, setSelection, setWorkspace, useApp, type Draft, type OutgoingAttachment, type Selection } from "../state/store.ts";
import { IconBranch, IconClose, IconFile, IconFolder, IconPaperclip, IconSend, IconStop } from "./icons.tsx";
import { ModeSelect } from "./ModeSelect.tsx";
import { ModelPicker } from "./ModelPicker.tsx";

const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;

function readFile(file: File): Promise<OutgoingAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Lecture impossible"));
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

/** Zone de saisie flottante : un nuage posé sur le papier (ou sur le ciel à l'accueil). */
export function Composer({
  selection,
  mode,
  running,
  placeholder = "Décris ce que tu veux faire",
  pickerOpen,
  autoFocus,
  workspace,
}: {
  selection: Selection;
  mode: ExecutionMode;
  running: boolean;
  placeholder?: string;
  pickerOpen?: boolean;
  autoFocus?: boolean;
  /** Choix racine / worktree, proposé seulement pour un nouveau thread. */
  workspace?: Draft["workspace"];
}) {
  const providers = useApp((s) => s.providers);
  const connected = useApp((s) => s.connection.state === "open");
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

  // Aperçus libérés quand le composer disparaît (les fichiers retirés le sont tout de suite).
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl)), []);

  async function addFiles(list: FileList | File[]) {
    const incoming = [...list];
    if (!incoming.length) return;
    const tooBig = incoming.find((f) => f.size > MAX_BYTES);
    if (tooBig) {
      setError(`« ${tooBig.name} » dépasse 10 Mo.`);
      return;
    }
    if (files.length + incoming.length > MAX_FILES) {
      setError(`${MAX_FILES} pièces jointes au maximum.`);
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

  /** Pendant un tour : « auto » met le message en file, « steer » redirige le tour. */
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
        "relative rounded-[var(--radius-bubble)] bg-cloud-warm shadow-[var(--shadow-ink)] ring-1 transition-shadow focus-within:ring-2 focus-within:ring-sky/45",
        dragging ? "ring-2 ring-sky" : "ring-cloud-shade/70",
      )}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-1 z-10 grid place-items-center rounded-[calc(var(--radius-bubble)-4px)] border-2 border-dashed border-sky/50 bg-cloud-warm/90 text-sm font-medium text-sky-ink">
          Dépose tes fichiers ici
        </div>
      )}
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-3 pt-3" aria-label="Pièces jointes">
          {files.map((f, i) => (
            <li key={i} className="group relative flex max-w-[220px] items-center gap-2 rounded-[var(--radius-chip)] bg-cloud-line/80 py-1 pr-7 pl-1 text-xs text-ink">
              {f.previewUrl ? (
                <img src={f.previewUrl} alt="" className="size-8 shrink-0 rounded-md object-cover" />
              ) : (
                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-cloud-warm text-ink-soft">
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
                className="absolute top-1/2 right-1 -translate-y-1/2 rounded-md p-0.5 text-ink-mute hover:bg-cloud-shade hover:text-ink"
                aria-label={`Retirer ${f.name}`}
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
        rows={1}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label="Message"
        className="block max-h-[260px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[0.9375rem] leading-relaxed text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
      />
      {error && <p className="px-4 pb-1 text-xs text-ember">{error}</p>}
      <div className="flex items-center gap-1 px-2 pb-2">
        <input ref={picker} type="file" multiple hidden onChange={(e) => (e.target.files && void addFiles(e.target.files), (e.target.value = ""))} />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className="grid size-8 shrink-0 place-items-center rounded-[var(--radius-chip)] text-ink-mute transition-colors hover:bg-cloud-line hover:text-ink disabled:opacity-60"
          aria-label="Joindre des fichiers"
          title="Joindre des fichiers ou des images (glisser-déposer et coller aussi)"
        >
          <IconPaperclip width={18} height={18} />
        </button>
        <ModelPicker
          providers={providers}
          value={selection}
          onChange={(sel) => void setSelection(sel)}
          disabled={running || !connected}
          defaultOpen={pickerOpen}
          prefer={workspace ? "down" : "up"}
        />
        <ModeSelect value={mode} onChange={(m) => void setMode(m)} disabled={!connected} prefer={workspace ? "down" : "up"} />
        {workspace && <WorkspaceToggle value={workspace} onChange={setWorkspace} />}
        <span className="ml-auto" />
        {running && canSend && (
          <>
            <button
              type="button"
              onClick={() => void submit("steer")}
              className="h-8 shrink-0 rounded-[var(--radius-chip)] px-2.5 text-xs font-medium text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink"
              title="Arrêter ce tour et repartir avec ce message (Ctrl+Entrée)"
            >
              Rediriger
            </button>
            <button
              type="button"
              onClick={() => void submit("auto")}
              className="grid size-9 shrink-0 place-items-center rounded-full bg-sky text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
              aria-label="Mettre en file"
              title="Mettre en file : partira après ce tour (Entrée)"
            >
              <IconSend />
            </button>
          </>
        )}
        {running ? (
          <button
            type="button"
            onClick={() => void interrupt()}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
            aria-label="Arrêter"
            title="Arrêter (Échap)"
          >
            <IconStop />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSend}
            className={cx(
              "grid size-9 shrink-0 place-items-center rounded-full transition-all",
              canSend ? "bg-sky text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px" : "bg-cloud-line text-ink-mute",
            )}
            aria-label="Envoyer"
            title="Envoyer (Entrée, Maj+Entrée pour aller à la ligne)"
          >
            <IconSend />
          </button>
        )}
      </div>
    </div>
  );
}

/** Où travaillera le nouveau thread : à la racine du projet, ou dans un worktree git isolé. */
function WorkspaceToggle({ value, onChange }: { value: Draft["workspace"]; onChange: (v: Draft["workspace"]) => void }) {
  const options = [
    { id: "root" as const, label: "Projet", title: "Travailler directement dans le dossier du projet", Icon: IconFolder },
    { id: "worktree" as const, label: "Worktree", title: "Isoler le thread dans un worktree git, sur sa propre branche", Icon: IconBranch },
  ];
  return (
    <div role="radiogroup" aria-label="Espace de travail" className="ml-1 flex shrink-0 rounded-[var(--radius-chip)] bg-cloud-line/70 p-0.5">
      {options.map(({ id, label, title, Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          title={title}
          onClick={() => onChange(id)}
          className={cx(
            "flex items-center gap-1 rounded-[calc(var(--radius-chip)-2px)] px-2 py-1 text-xs font-medium transition-colors",
            value === id ? "bg-cloud-warm text-ink shadow-[var(--shadow-ink-sm)]" : "text-ink-mute hover:text-ink",
          )}
        >
          <Icon width={14} height={14} />
          {label}
        </button>
      ))}
    </div>
  );
}
