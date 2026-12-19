import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cx } from "@yume/ui";
import type { ProviderInfo } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { compactModel } from "../lib/models.ts";
import { openScreen, refreshProviders, type Selection } from "../state/store.ts";
import { IconCheck, IconChevron, IconCopy, IconSettings } from "./icons.tsx";
import { Popover, listEntry } from "./Popover.tsx";

export function modelLabel(providers: ProviderInfo[], sel: Selection, t: Messages) {
  const p = providers.find((x) => x.id === sel.providerId);
  const m = p?.models.find((x) => x.id === (sel.model ?? "")) ?? (sel.model ? { label: sel.model } : p?.models[0]);
  return { provider: p?.label ?? sel.providerId, model: m?.label ?? t.models.default };
}

function statusText(p: ProviderInfo, t: Messages) {
  if (p.availability.state === "ready") {
    // "codex-cli 0.179.0", "2.1.353 (Claude Code)": keep the version number.
    const version = p.availability.version?.split(/\s+/).find((w) => /\d/.test(w));
    return version ?? p.availability.version ?? t.models.ready;
  }
  return p.availability.state === "planned" ? t.models.soon : t.models.notInstalled;
}

/**
 * Agent + model picker in two columns: agents on the left, models (or the install command)
 * on the right. Rendered above everything in a popover, placed where there is room.
 */
export function ModelPicker({
  providers: all,
  value,
  onChange,
  disabled,
  defaultOpen = false,
  prefer = "up",
  compact = false,
}: {
  providers: ProviderInfo[];
  value: Selection;
  onChange: (sel: Selection) => void;
  disabled?: boolean;
  defaultOpen?: boolean;
  /** Preferred direction: down on the home screen (room below the composer). */
  prefer?: "up" | "down";
  /** During a turn (the choice is locked and the thread header names it): the model's name leaves room
   *  sooner for Steer, Queue and Stop, and the whole chip gives way on a narrow composer. */
  compact?: boolean;
}) {
  const t = useT();
  // Only the agents turned on in Settings (plus the current one, so it never disappears).
  const providers = all.filter((p) => p.enabled !== false || p.id === value.providerId);
  const [open, setOpen] = useState(defaultOpen);
  const [focused, setFocused] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const models = useRef<HTMLDivElement>(null);
  const label = modelLabel(providers, value, t);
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
        title={`${label.provider}, ${label.model}`}
        className={cx(
          "yume-press flex h-8 min-w-0 items-center gap-1.5 rounded-chip pr-1.5 pl-2.5 text-sm whitespace-nowrap transition-colors disabled:opacity-60",
          open ? "bg-cloud-line" : "bg-cloud-line/55 hover:bg-cloud-line",
          compact && "@max-md/composer:hidden",
        )}
      >
        {/* The agent's name never wraps; on a narrow composer the model gives way first. */}
        <span className="shrink-0 font-medium text-ink">{label.provider}</span>
        <span className={cx("min-w-0 truncate text-ink-soft", compact ? "@max-2xl/composer:hidden" : "@max-sm/composer:hidden")}>
          {compactModel(label.provider, label.model)}
        </span>
        <IconChevron width={16} height={16} className={cx("shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />
      </button>

      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={480} prefer={prefer} label={t.models.picker}>
        <div className="grid min-h-0 flex-1 grid-cols-[190px_minmax(0,1fr)]">
          <div className="flex min-h-0 flex-col border-r border-cloud-line bg-cloud">
          <ul className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox" aria-label={t.models.agents}>
            {providers.map((p) => {
              const active = p.id === shown?.id;
              const ready = p.availability.state === "ready";
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={value.providerId === p.id}
                    data-active={active || undefined}
                    onMouseEnter={() => setFocused(p.id)}
                    onFocus={() => setFocused(p.id)}
                    onClick={(e) => {
                      flushSync(() => setFocused(p.id));
                      // From the keyboard (Enter or Space), go on to this agent's models.
                      if (e.detail === 0) listEntry(models.current)?.focus();
                    }}
                    className={cx(
                      "flex w-full items-center gap-2.5 rounded-chip px-2.5 py-2 text-left -outline-offset-2",
                      active ? "bg-cloud-line" : "hover:bg-cloud-line/60 focus-visible:bg-cloud-line/60",
                    )}
                  >
                    <span className={cx("size-2 shrink-0 rounded-full", ready ? "bg-leaf" : "bg-cloud-shade")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cx("block truncate text-sm font-medium", ready ? "text-ink" : "text-ink-mute")}>{p.label}</span>
                      <span className="block truncate text-2xs text-ink-mute">{statusText(p, t)}</span>
                    </span>
                    {value.providerId === p.id && <IconCheck width={15} height={15} className="shrink-0 text-sky-ink" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              openScreen("settings", "agents");
            }}
            className="m-1.5 mt-0 flex items-center gap-2 rounded-chip px-2.5 py-1.5 text-left text-xs text-ink-mute hover:bg-cloud-line hover:text-ink"
          >
            <IconSettings width={14} height={14} />
            {t.models.manage}
          </button>
          </div>

          {shown && (
            <div className="flex min-h-0 flex-col">
              {shown.availability.state === "ready" ? (
                <div ref={models} className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox" aria-label={t.models.modelsOf(shown.label)}>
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
                          "flex w-full items-center gap-3 rounded-chip px-2.5 py-2 text-left -outline-offset-2",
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
  const t = useT();
  const [copied, setCopied] = useState(false);
  const hint = provider.availability.state === "missing" ? provider.availability.installHint : undefined;
  return (
    <div className="space-y-3 p-4 text-sm">
      <p className="font-medium text-ink">{t.models.notInstalled}</p>
      {hint && (
        <div className="flex items-start gap-2 rounded-chip bg-night px-3 py-2.5 font-mono text-xs leading-relaxed text-night-ink">
          <code className="min-w-0 flex-1 break-words">{hint}</code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(hint).then(() => setCopied(true));
              setTimeout(() => setCopied(false), 1500);
            }}
            className="shrink-0 rounded-icon p-0.5 text-white/60 hover:text-white"
            aria-label={t.models.copyCommand}
            title={copied ? t.common.copied : t.common.copy}
          >
            {copied ? <IconCheck width={15} height={15} /> : <IconCopy width={15} height={15} />}
          </button>
        </div>
      )}
    </div>
  );
}
