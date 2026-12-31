import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { kbd } from "../lib/kbd.ts";
import { STASH_LIMIT, type StashedDraft } from "../lib/prompt-stash.ts";
import { IconNote, IconPaperclip, IconPlus } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

/** Only prepare previews while the menu is visible, out of the typing path. */
function DraftPreview({ item }: { item: StashedDraft }) {
  const t = useT();
  const { text, design, files } = item.draft;
  const kind = design && t.design.kinds[design];
  const summary = text.trim().slice(0, 240) || files[0]?.name || kind || t.composer.message;
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 wrap-anywhere">{summary}</span>
        {kind && kind !== summary && <span className="block truncate text-xs text-ink-mute">{kind}</span>}
        {item.missingFiles && <span className="block text-xs text-ember-ink">{t.composer.reattach}</span>}
      </span>
      {files.length > 0 && (
        <span className="flex items-center gap-0.5 text-xs text-ink-soft" title={files.map((f) => f.name).join(", ")}>
          <IconPaperclip width={15} height={15} />
          <span className="sr-only">{t.composer.attachments} </span>{files.length}
        </span>
      )}
    </>
  );
}

/** A draft stays editable after recall. Choosing another one puts the current draft aside. */
export function PromptStash({
  items, writing, disabled, prefer, onOpen, onPick,
}: {
  items: readonly StashedDraft[];
  writing: boolean;
  disabled: boolean;
  prefer: "up" | "down";
  onOpen: () => void;
  onPick: (item?: StashedDraft) => void;
}) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const label = items.length ? t.composer.stashed(items.length) : t.composer.stash;
  const full = items.length >= STASH_LIMIT;
  const pick = (item?: StashedDraft) => {
    setOpen(false);
    onPick(item);
  };
  const shortcut = <kbd className="shrink-0 rounded border border-cloud-shade px-1 text-2xs whitespace-nowrap text-ink-mute phone:hidden">{kbd("Mod+S")}</kbd>;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        data-stash=""
        disabled={disabled}
        aria-label={label}
        aria-haspopup={items.length ? "dialog" : undefined}
        aria-expanded={items.length ? open : undefined}
        title={items.length ? label : `${label} (${kbd("Mod+S")})`}
        onClick={() => {
          if (!items.length) return pick();
          onOpen();
          setOpen(!open);
        }}
        className={cx(
          "yume-press absolute right-3 mt-2 flex h-8 min-w-8 items-center justify-center gap-0.5 rounded-chip px-1.5 text-xs font-medium tabular-nums hover:bg-cloud-line hover:text-ink disabled:opacity-60",
          items.length ? "bg-sky/8 text-sky-ink" : "text-ink-mute",
        )}
      >
        <IconNote width={18} height={18} />
        {items.length > 0 && <span aria-live="polite">{items.length}</span>}
      </button>
      <Popover anchor={anchor} open={open && !disabled} onClose={() => setOpen(false)} width={336} prefer={prefer} align="end" label={label}>
        <div className="yume-scroll min-h-0 overflow-y-auto p-1.5">
          <p className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-ink-mute">{label}</p>
          <div role="listbox" aria-label={label}>
            {writing && !full && (
              <button
                type="button" role="option" aria-selected={false} onClick={() => pick()}
                className="yume-item flex min-h-10 w-full items-center gap-2 rounded-item px-2.5 py-2 text-sm font-medium text-sky-ink hover:bg-cloud-line"
              >
                <IconPlus width={16} height={16} />
                <span className="mr-auto">{t.composer.stash}</span>
                {shortcut}
              </button>
            )}
            {items.map((item, index) => (
              <button
                type="button" key={index} role="option" aria-selected={false} onClick={() => pick(item)}
                className="yume-item flex min-h-10 w-full items-center gap-2 rounded-item px-2.5 py-2 text-left text-sm hover:bg-cloud-line"
              >
                <DraftPreview item={item} />
                {!writing && index === 0 && shortcut}
              </button>
            ))}
          </div>
          {writing && (
            <p className="border-t border-cloud-line px-2.5 pt-2 pb-1 text-xs text-ink-mute">
              {full && `${t.composer.stashFull(STASH_LIMIT)} `}{t.composer.stashSwap}
            </p>
          )}
        </div>
      </Popover>
    </>
  );
}
