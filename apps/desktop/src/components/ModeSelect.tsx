import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { ExecutionMode } from "@yume/protocol";
import { IconCheck, IconShield } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

export const MODES: { id: ExecutionMode; label: string; short: string; hint: string }[] = [
  {
    id: "approval-required",
    label: "Approbation requise",
    short: "Approbation",
    hint: "Chaque action sensible attend ton accord. Sans carte d'approbation, l'agent reste en lecture seule.",
  },
  { id: "auto-accept-edits", label: "Éditions acceptées", short: "Éditions", hint: "L'agent modifie les fichiers du dossier, le reste reste encadré." },
  { id: "full-access", label: "Accès complet", short: "Accès complet", hint: "Commandes et fichiers sans rien demander. À réserver aux worktrees." },
];

/** Puce du mode d'exécution, à côté du sélecteur d'agent. */
export function ModeSelect({
  value,
  onChange,
  disabled,
  prefer = "up",
}: {
  value: ExecutionMode;
  onChange: (m: ExecutionMode) => void;
  disabled?: boolean;
  prefer?: "up" | "down";
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const current = MODES.find((m) => m.id === value) ?? MODES[1]!;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Mode : ${current.label}`}
        className={cx(
          "flex shrink-0 items-center gap-1.5 rounded-[var(--radius-chip)] px-2 py-1.5 text-sm transition-colors hover:bg-cloud-line disabled:opacity-60",
          value === "full-access" ? "text-ember" : value === "approval-required" ? "text-sky-ink" : "text-ink-soft",
        )}
      >
        <IconShield width={16} height={16} />
        <span className="hidden md:inline">{current.short}</span>
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={340} prefer={prefer} label="Mode d'exécution">
        <div className="p-1.5" role="listbox" aria-label="Mode d'exécution">
          {MODES.map((m) => {
            const checked = m.id === value;
            return (
              <button
                key={m.id}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => {
                  onChange(m.id);
                  setOpen(false);
                }}
                className={cx(
                  "flex w-full items-start gap-3 rounded-[var(--radius-chip)] px-2.5 py-2 text-left outline-none",
                  checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{m.label}</span>
                  <span className={cx("block text-xs leading-snug", checked ? "text-white/80" : "text-ink-mute")}>{m.hint}</span>
                </span>
                {checked && <IconCheck width={16} height={16} className="mt-0.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}
