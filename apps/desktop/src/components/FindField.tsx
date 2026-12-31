import type { Ref } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { kbd } from "../lib/kbd.ts";
import { isComposing } from "../lib/shortcuts.ts";
import { IconChevron, IconClose, IconSearch } from "./icons.tsx";

interface FindFieldProps {
  input: Ref<HTMLInputElement>;
  label: string;
  query: string;
  onQuery: (value: string) => void;
  count: number;
  index: number;
  complete: boolean;
  onStep: (step: 1 | -1) => void;
  onClose: () => void;
  inline?: boolean;
}

/** Shared keyboard, result count and controls for finding text in the current view. */
export function FindField({ input, label, query, onQuery, count, index, complete, onStep, onClose, inline }: FindFieldProps) {
  const t = useT();
  const words = query.trim();
  const status = words && (count ? t.thread.findCount(index + 1, count) : complete ? t.thread.noMatches : "…");
  return (
    <div
      role="search"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || isComposing(e.nativeEvent)) return;
        // The focused control can also be the next or previous button.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      className={cx(
        "yume-enter flex items-center gap-1 rounded-bubble bg-cloud-warm py-1 pr-1 pl-3 ring-1 ring-cloud-shade",
        inline ? "mx-3 mb-2 shrink-0" : "absolute top-3 right-4 z-10 max-w-[calc(100%-2rem)] shadow-[var(--shadow-ink)] phone:inset-x-3 phone:max-w-none",
      )}
    >
      <IconSearch width={15} height={15} className="shrink-0 text-ink-mute" />
      <input
        ref={input}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (isComposing(e.nativeEvent)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
          }
        }}
        placeholder={inline ? label : t.thread.findPlaceholder}
        aria-label={label}
        className="w-44 min-w-0 flex-auto rounded-chip bg-transparent px-1 py-1 text-sm text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none phone:flex-1"
      />
      <span className="shrink-0 text-right text-xs text-ink-mute @sm/transcript:min-w-14" aria-live="polite" title={status}>
        <span className={inline ? "sr-only" : "@max-sm/transcript:sr-only"}>{status}</span>
        <span className="rounded-chip bg-cloud-line px-1.5 py-0.5 tabular-nums empty:hidden @sm/transcript:hidden" aria-hidden>
          {words && (count ? `${index + 1}/${count}` : complete ? "0" : "…")}
        </span>
      </span>
      <button
        type="button"
        onClick={() => onStep(-1)}
        disabled={!count}
        aria-label={t.thread.prevMatch}
        title={`${t.thread.prevMatch} (${kbd("Shift+Enter")})`}
        className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-40 phone:size-9"
      >
        <IconChevron width={15} height={15} className="rotate-180" />
      </button>
      <button
        type="button"
        onClick={() => onStep(1)}
        disabled={!count}
        aria-label={t.thread.nextMatch}
        title={`${t.thread.nextMatch} (${kbd("Enter")})`}
        className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-40 phone:size-9"
      >
        <IconChevron width={15} height={15} />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t.common.close}
        title={`${t.common.close} (${kbd("Esc")})`}
        className="grid size-7 shrink-0 place-items-center rounded-chip text-ink-soft hover:bg-cloud-line hover:text-ink phone:size-9"
      >
        <IconClose width={15} height={15} />
      </button>
    </div>
  );
}
