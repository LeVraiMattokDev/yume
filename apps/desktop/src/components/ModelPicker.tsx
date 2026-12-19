import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import type { ProviderInfo } from "@yume/protocol";
import { refreshProviders, type Selection } from "../state/store.ts";
import { IconCheck, IconChevron, IconCopy } from "./icons.tsx";
import { Popover } from "./Popover.tsx";

export function modelLabel(providers: ProviderInfo[], sel: Selection) {
  const p = providers.find((x) => x.id === sel.providerId);
  const m = p?.models.find((x) => x.id === (sel.model ?? "")) ?? (sel.model ? { label: sel.model } : p?.models[0]);
  return { provider: p?.label ?? sel.providerId, model: m?.label ?? "Par défaut" };
}

const CAPABILITIES: [keyof ProviderInfo["capabilities"], string][] = [
  ["resume", "Reprise"],
  ["mcp", "MCP"],
  ["interactiveApproval", "Approbations"],
  ["images", "Images"],
];

function statusText(p: ProviderInfo) {
  if (p.availability.state === "ready") {
    // « codex-cli 0.179.0 », « 2.1.353 (Claude Code) » : on garde le numéro de version.
    const version = p.availability.version?.split(/\s+/).find((w) => /\d/.test(w));
    return version ?? p.availability.version ?? "Prêt";
  }
  return p.availability.state === "planned" ? "Bientôt" : "Non installé";
}

/**
 * Sélecteur agent + modèle, en deux colonnes : les agents à gauche, les modèles (ou la marche à suivre
 * pour installer l'agent) à droite. Rendu au-dessus de tout via un popover, placé selon la place libre.
 */
export function ModelPicker({
  providers,
  value,
  onChange,
  disabled,
  defaultOpen = false,
  prefer = "up",
}: {
  providers: ProviderInfo[];
  value: Selection;
  onChange: (sel: Selection) => void;
  disabled?: boolean;
  defaultOpen?: boolean;
  /** Sens d'ouverture préféré : vers le bas à l'accueil (place libre sous la zone de saisie). */
  prefer?: "up" | "down";
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [focused, setFocused] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const label = modelLabel(providers, value);
  const shown = providers.find((p) => p.id === (focused ?? value.providerId)) ?? providers[0];

  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        onClick={() => {
          setFocused(null);
          if (!open) void refreshProviders().catch(() => {});
          setOpen((v) => !v);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="flex min-w-0 items-center gap-1.5 rounded-[var(--radius-chip)] px-2.5 py-1.5 text-sm text-ink-soft transition-colors hover:bg-cloud-line hover:text-ink disabled:opacity-60"
      >
        <span className="font-medium text-ink">{label.provider}</span>
        <span className="truncate text-ink-mute">{label.model}</span>
        <IconChevron width={16} height={16} className={cx("shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />
      </button>

      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={560} prefer={prefer} label="Agent et modèle">
        <div className="grid min-h-0 flex-1 grid-cols-[200px_minmax(0,1fr)]">
          <ul className="yume-scroll min-h-0 overflow-y-auto border-r border-cloud-line bg-cloud p-1.5" role="listbox" aria-label="Agents">
            {providers.map((p) => {
              const active = p.id === shown?.id;
              const ready = p.availability.state === "ready";
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={value.providerId === p.id}
                    onMouseEnter={() => setFocused(p.id)}
                    onFocus={() => setFocused(p.id)}
                    onClick={() => setFocused(p.id)}
                    className={cx(
                      "flex w-full items-center gap-2.5 rounded-[var(--radius-chip)] px-2.5 py-2 text-left outline-none",
                      active ? "bg-cloud-line" : "hover:bg-cloud-line/60 focus-visible:bg-cloud-line/60",
                    )}
                  >
                    <span className={cx("size-2 shrink-0 rounded-full", ready ? "bg-leaf" : "bg-cloud-shade")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cx("block truncate text-sm font-medium", ready ? "text-ink" : "text-ink-mute")}>{p.label}</span>
                      <span className="block truncate text-2xs text-ink-mute">{statusText(p)}</span>
                    </span>
                    {value.providerId === p.id && <IconCheck width={15} height={15} className="shrink-0 text-sky-ink" />}
                  </button>
                </li>
              );
            })}
          </ul>

          {shown && (
            <div className="flex min-h-0 flex-col">
              <div className="flex flex-wrap gap-1 border-b border-cloud-line px-3 py-2.5">
                {CAPABILITIES.map(([key, text]) => (
                  <span
                    key={key}
                    className={cx(
                      "rounded-full px-2 py-0.5 text-2xs",
                      shown.capabilities?.[key] ? "bg-sky/10 text-sky-ink" : "bg-cloud-line text-ink-mute line-through decoration-ink-mute/50",
                    )}
                  >
                    {text}
                  </span>
                ))}
              </div>
              {shown.availability.state === "ready" ? (
                <div className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox" aria-label={`Modèles ${shown.label}`}>
                  {shown.models.map((m) => {
                    const checked = value.providerId === shown.id && (value.model ?? "") === m.id;
                    return (
                      <button
                        key={m.id || "default"}
                        type="button"
                        role="option"
                        aria-selected={checked}
                        onClick={() => {
                          onChange({ providerId: shown.id, model: m.id || null });
                          setOpen(false);
                        }}
                        className={cx(
                          "flex w-full items-center gap-3 rounded-[var(--radius-chip)] px-2.5 py-2 text-left outline-none",
                          checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{m.label}</span>
                          {m.hint && <span className={cx("block truncate text-xs", checked ? "text-white/75" : "text-ink-mute")}>{m.hint}</span>}
                        </span>
                        {checked && <IconCheck width={16} height={16} />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <InstallHint provider={shown} />
              )}
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}

function InstallHint({ provider }: { provider: ProviderInfo }) {
  const [copied, setCopied] = useState(false);
  const hint = provider.availability.state === "missing" ? provider.availability.installHint : undefined;
  return (
    <div className="space-y-3 p-4 text-sm">
      <p className="text-ink">
        {provider.label} n'est pas installé sur la machine du daemon.
        {provider.availability.state === "missing" && <span className="mt-1 block text-xs text-ink-mute">{provider.availability.reason}</span>}
      </p>
      {hint && (
        <div className="flex items-start gap-2 rounded-[var(--radius-chip)] bg-night px-3 py-2.5 font-mono text-xs leading-relaxed text-night-ink">
          <code className="min-w-0 flex-1 break-words">{hint}</code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(hint).then(() => setCopied(true));
              setTimeout(() => setCopied(false), 1500);
            }}
            className="shrink-0 rounded-md p-0.5 text-white/60 hover:text-white"
            aria-label="Copier la commande"
            title={copied ? "Copié" : "Copier"}
          >
            {copied ? <IconCheck width={15} height={15} /> : <IconCopy width={15} height={15} />}
          </button>
        </div>
      )}
      <p className="text-xs text-ink-mute">Une fois installé, rouvre ce menu : Yume le détecte tout seul.</p>
    </div>
  );
}
