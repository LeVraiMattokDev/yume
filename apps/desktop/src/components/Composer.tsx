import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "@yume/ui";
import { interrupt, send, setSelection, useApp, type Selection } from "../state/store.ts";
import { IconSend, IconStop } from "./icons.tsx";
import { ModelPicker } from "./ModelPicker.tsx";

/** Zone de saisie flottante : un nuage posé sur le papier (ou sur le ciel à l'accueil). */
export function Composer({
  selection,
  running,
  placeholder = "Décris ce que tu veux faire",
  pickerOpen,
  autoFocus,
}: {
  selection: Selection;
  running: boolean;
  placeholder?: string;
  pickerOpen?: boolean;
  autoFocus?: boolean;
}) {
  const providers = useApp((s) => s.providers);
  const connected = useApp((s) => s.connection.state === "open");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [text]);

  async function submit() {
    const value = text.trim();
    if (!value || running || !connected) return;
    setError(null);
    setText("");
    try {
      await send(value);
    } catch (err) {
      setText(value);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  const canSend = text.trim().length > 0 && connected && !running;

  return (
    <div className="rounded-[var(--radius-bubble)] bg-cloud-warm shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade/70 transition-shadow focus-within:ring-2 focus-within:ring-sky/45">
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label="Message"
        className="block max-h-[260px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[0.9375rem] leading-relaxed text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
      />
      {error && <p className="px-4 pb-1 text-xs text-ember">{error}</p>}
      <div className="flex items-center gap-2 px-2 pb-2">
        <ModelPicker
          providers={providers}
          value={selection}
          onChange={(sel) => void setSelection(sel)}
          disabled={running || !connected}
          defaultOpen={pickerOpen}
        />
        <span className="ml-auto hidden text-2xs text-ink-mute sm:block">Maj+Entrée pour aller à la ligne</span>
        {running ? (
          <button
            type="button"
            onClick={() => void interrupt()}
            className="grid size-9 place-items-center rounded-full bg-ink text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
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
              "grid size-9 place-items-center rounded-full transition-all",
              canSend ? "bg-sky text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px" : "bg-cloud-line text-ink-mute",
            )}
            aria-label="Envoyer"
            title="Envoyer (Entrée)"
          >
            <IconSend />
          </button>
        )}
      </div>
    </div>
  );
}
