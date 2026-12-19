import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { ProviderInfo } from "@yume/protocol";
import type { Selection } from "../state/store.ts";
import { IconCheck, IconChevron } from "./icons.tsx";

export function modelLabel(providers: ProviderInfo[], sel: Selection) {
  const p = providers.find((x) => x.id === sel.providerId);
  const m = p?.models.find((x) => x.id === (sel.model ?? "")) ?? (sel.model ? { label: sel.model } : p?.models[0]);
  return { provider: p?.label ?? sel.providerId, model: m?.label ?? "Par défaut" };
}

/**
 * Sélecteur provider + modèle. S'ouvre vers le haut depuis la zone de saisie.
 * Les agents non installés ou à venir restent visibles (on sait ce qui existe), mais désactivés.
 */
export function ModelPicker({
  providers,
  value,
  onChange,
  disabled,
  defaultOpen = false,
}: {
  providers: ProviderInfo[];
  value: Selection;
  onChange: (sel: Selection) => void;
  disabled?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const root = useRef<HTMLDivElement>(null);
  const label = modelLabel(providers, value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) root.current?.querySelector<HTMLButtonElement>("[aria-checked='true']")?.focus();
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-[var(--radius-chip)] px-2.5 py-1.5 text-sm text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink disabled:opacity-60"
      >
        <span className="font-medium text-ink">{label.provider}</span>
        <span className="text-ink-mute">{label.model}</span>
        <IconChevron width={16} height={16} className={cx("text-ink-mute transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Agent et modèle"
          className="yume-enter yume-scroll absolute bottom-full left-0 z-30 mb-2 max-h-[min(460px,60vh)] w-[320px] overflow-y-auto rounded-[var(--radius-bubble)] bg-cloud-warm p-1.5 shadow-[var(--shadow-ink-lg)] ring-1 ring-cloud-shade"
        >
          {providers.map((p) => {
            const ready = p.availability.state === "ready";
            return (
              <div key={p.id} className="py-1">
                <div className="flex items-baseline justify-between px-2.5 pt-1 pb-1">
                  <span className={cx("text-sm font-semibold", ready ? "text-ink" : "text-ink-mute")}>{p.label}</span>
                  <span className="text-2xs text-ink-mute">
                    {p.availability.state === "ready"
                      ? p.availability.version?.split(" ")[0]
                      : p.availability.state === "planned"
                        ? "Bientôt"
                        : "Non installé"}
                  </span>
                </div>
                {ready &&
                  p.models.map((m) => {
                    const checked = value.providerId === p.id && (value.model ?? "") === m.id;
                    return (
                      <button
                        key={m.id || "default"}
                        type="button"
                        role="option"
                        aria-selected={checked}
                        aria-checked={checked}
                        onClick={() => {
                          onChange({ providerId: p.id, model: m.id || null });
                          setOpen(false);
                        }}
                        className={cx(
                          "flex w-full items-center gap-3 rounded-[var(--radius-chip)] px-2.5 py-2 text-left outline-none",
                          checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{m.label}</span>
                          {m.hint && <span className={cx("block truncate text-xs", checked ? "text-white/75" : "text-ink-mute")}>{m.hint}</span>}
                        </span>
                        {checked && <IconCheck width={16} height={16} />}
                      </button>
                    );
                  })}
                {p.availability.state === "missing" && <p className="px-2.5 pb-1 text-xs text-ink-mute">{p.availability.reason}</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
