import { useEffect, useState } from "react";
import type { Baku, BakuNote } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { isComposing } from "../../lib/shortcuts.ts";
import { useDraft } from "../../lib/use-draft.ts";
import { attempt, call, onDaemonEvent, useApp } from "../../state/store.ts";
import { FIELD } from "../Field.tsx";
import { IconPlus } from "../icons.tsx";
import { RemoveButton } from "../RemoveButton.tsx";
import { Tooltip } from "../Tooltip.tsx";
import { Empty, leaveField } from "./fields.tsx";

/** What a Baku keeps in mind: its own notes and those of the user, all editable. */
export function Memory({ baku }: { baku: Baku }) {
  const t = useT();
  const [notes, setNotes] = useState<BakuNote[] | null>(null);
  const [draft, setDraft, forgetDraft] = useDraft(`${baku.id}:note`, () => "");
  const [busy, setBusy] = useState(false);
  const connected = useApp((s) => s.connection.state === "open");

  useEffect(() => {
    if (!connected) return;
    const off = onDaemonEvent((e) => {
      if (e.type === "baku.notes" && e.bakuId === baku.id) setNotes(e.notes);
    });
    attempt(call("bakus.notes", { bakuId: baku.id }).then(setNotes));
    return off;
  }, [baku.id, connected]);

  const add = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await call("bakus.saveNote", { bakuId: baku.id, text });
      forgetDraft();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="yume-scroll h-full overflow-y-auto px-5 py-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          attempt(add());
        }}
        className="flex items-center gap-2"
      >
        <input value={draft} readOnly={busy} onChange={(e) => setDraft(e.target.value)} onKeyDown={leaveField} maxLength={2000} aria-label={t.baku.memory.add} placeholder={t.baku.memory.hint} className={FIELD} />
        <Tooltip label={t.baku.memory.add}>
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label={t.baku.memory.add}
            className="yume-press grid size-9 shrink-0 place-items-center rounded-chip bg-sky text-white shadow-[var(--shadow-ink-sm)] disabled:bg-cloud-line disabled:text-ink-mute disabled:shadow-none"
          >
            <IconPlus width={18} height={18} />
          </button>
        </Tooltip>
      </form>
      {notes?.length === 0 && <Empty baku={baku} title={t.baku.memory.empty} text={t.baku.memory.emptyHint(baku.name)} />}
      <ul className="mt-4 space-y-2">
        {[...(notes ?? [])].reverse().map((note) => (
          <Note key={note.id} note={note} />
        ))}
      </ul>
    </div>
  );
}

function Note({ note }: { note: BakuNote }) {
  const t = useT();
  const [text, setText] = useState(note.text);
  useEffect(() => setText(note.text), [note.text]);

  const save = () => {
    const next = text.trim();
    if (!next || next === note.text) return setText(note.text);
    attempt(call("bakus.saveNote", { bakuId: note.bakuId, noteId: note.id, text: next }));
  };

  return (
    <li className="group yume-enter relative rounded-control bg-cloud-warm ring-1 ring-cloud-shade focus-within:ring-2 focus-within:ring-sky/40">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !isComposing(e.nativeEvent)) {
            e.preventDefault();
            e.currentTarget.blur();
          } else leaveField(e);
        }}
        rows={1}
        maxLength={2000}
        aria-label={t.baku.memory.hint}
        className="block field-sizing-content w-full resize-none bg-transparent py-2.5 pr-10 pl-3.5 text-sm leading-relaxed text-ink outline-none"
      />
      <div className="absolute top-1.5 right-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <RemoveButton label={t.baku.memory.remove} confirm={t.common.delete} onRemove={() => attempt(call("bakus.deleteNote", { bakuId: note.bakuId, noteId: note.id }))} />
      </div>
    </li>
  );
}
