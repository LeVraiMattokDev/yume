import { AgentMark } from "./AgentMark.tsx";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { cx } from "@yume/ui";
import { findModel, type FavoriteModel, type ModelOption, type ProviderInfo } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { favoriteEntries, isFavorite, toggleFavorite } from "../lib/favorites.ts";
import { compactModel, pickerModel, pickerModels } from "../lib/models.ts";
import { openScreen, refreshProviders, updateSettings, useApp, type Selection } from "../state/store.ts";
import { IconCheck, IconChevron, IconSettings, IconStar } from "./icons.tsx";
import { canBeFixed, CheckProviders, InstallCommand, providerSetup } from "./NoAgent.tsx";
import { Popover, listEntry } from "./Popover.tsx";

function chosenModel(providers: ProviderInfo[], sel: Selection) {
  const p = providers.find((x) => x.id === sel.providerId);
  const m = p && (sel.model
    ? findModel(p.models, sel.model)
    : findModel(p.models, "") ?? (p.defaultModel ? findModel(p.models, p.defaultModel) : undefined) ?? p.models[0]);
  return { p, m };
}

export function modelLabel(providers: ProviderInfo[], sel: Selection, t: Messages) {
  if (!providers.length) return { provider: t.common.loading, model: "" };
  const { p, m } = chosenModel(providers, sel);
  const entry: Partial<ModelOption> | undefined = m ?? (sel.model ? { label: sel.model } : undefined);
  // The default model goes by its name, once the agent told it.
  const name = entry?.id === "" ? (entry.resolved ? entry.hint ?? entry.resolved : t.welcome.configured) : entry?.label;
  return { provider: p?.label ?? sel.providerId, model: name ?? t.models.default };
}

/** What tells a contender or sub-agent from the others: its model (including a resolved default), or its agent when none is known. */
export function contenderName(providers: ProviderInfo[], sel: Selection, t: Messages) {
  const { provider } = modelLabel(providers, sel, t);
  const { m } = chosenModel(providers, sel);
  const name = m ? (m.id === "" ? (m.resolved ? m.hint ?? m.resolved : null) : m.label) : sel.model;
  return name ? compactModel(provider, name) : provider;
}

function statusText(p: ProviderInfo, t: Messages) {
  if (p.availability.state === "ready") {
    // "codex-cli 0.179.0", "2.1.353 (Claude Code)": keep the version number.
    const version = p.availability.version?.split(/\s+/).find((w) => /\d/.test(w));
    return version ?? p.availability.version ?? t.models.ready;
  }
  return providerSetup(p.availability, t)?.title ?? t.models.ready;
}

type Point = { x: number; y: number };

/**
 * Menu aim: whether the pointer, going from `prev` to `cur`, heads into the models column
 * (inside the triangle from `prev` to that column's left edge). Then crossing another agent on
 * the way does not switch the list under the pointer.
 */
export function aimsAt(prev: Point, cur: Point, rect: { left: number; top: number; bottom: number }): boolean {
  if (cur.x >= rect.left || cur.x <= prev.x) return false;
  const slope = (a: Point, b: Point) => (b.y - a.y) / (b.x - a.x);
  const top = { x: rect.left, y: rect.top - 8 };
  const bottom = { x: rect.left, y: rect.bottom + 8 };
  return slope(cur, top) < slope(prev, top) && slope(cur, bottom) > slope(prev, bottom);
}

/** Row of the pinned models, listed above the agents. */
const FAVORITES = "favorites";
const NO_FAVORITES: FavoriteModel[] = [];

/** How long a hover waits while the pointer aims at the models: it switches once the pointer rests. */
const AIM_DELAY_MS = 180;

/** The picker always has this height, whatever the agent: a longer list scrolls in its column. */
const HEIGHT = 360;

/**
 * Agent + model picker in two columns: agents on the left, models (or the install command)
 * on the right. Pinned models of every agent gather under Favorites, on top, and the picker
 * opens there when the current model is one of them. Rendered above everything in a popover, placed
 * where there is room.
 */
export function ModelPicker({
  providers: all,
  value,
  onChange,
  disabled,
  prefer = "up",
  compact = false,
  openRequest = 0,
}: {
  providers: ProviderInfo[];
  value: Selection;
  onChange: (sel: Selection) => void;
  disabled?: boolean;
  /** Preferred direction: down on the home screen (room below the composer). */
  prefer?: "up" | "down";
  /** During a turn (the choice is locked and the reply names its agent): the whole chip gives way on a narrow composer. */
  compact?: boolean;
  /** Opens the menu each time it changes (the /model command). */
  openRequest?: number;
}) {
  const t = useT();
  // Only the agents turned on in Settings (plus the current one, so it never disappears), those to install last.
  const on = all.filter((p) => p.enabled !== false || p.id === value.providerId);
  const installed = on.filter((p) => p.availability.state === "ready");
  const providers = [...installed, ...on.filter((p) => !installed.includes(p))];
  const [open, setOpen] = useState(false);
  const [query, search] = useState("");
  useEffect(() => { if (!open) search(""); }, [open]);
  const term = query.trim().toLowerCase();
  const matches = installed.flatMap((p) => pickerModels(p.models)
    .filter((m) => (m.id || m.resolved) && [p.label, p.id, m.id, m.label, m.resolved].join(" ").toLowerCase().includes(term))
    .map((model) => ({ provider: p, model })));
  const custom = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(query.trim()) && !matches.length;
  const [focused, setFocused] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const models = useRef<HTMLDivElement>(null);
  const modelsPane = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ prev: Point | null; cur: Point | null }>({ prev: null, cur: null });
  const aimTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAim = () => {
    if (aimTimer.current) clearTimeout(aimTimer.current);
    aimTimer.current = null;
  };
  useEffect(() => cancelAim, []);
  useEffect(() => {
    if (!open) cancelAim();
  }, [open]);
  const handled = useRef(openRequest);
  useEffect(() => {
    if (openRequest === handled.current) return;
    handled.current = openRequest;
    if (disabled) return;
    setFocused(null);
    void refreshProviders().catch(() => {});
    setOpen(true);
  }, [openRequest, disabled]);

  /** Hover on an agent: switch now, unless the pointer is on its way to the models. */
  const hoverAgent = (id: string) => {
    cancelAim();
    const { prev, cur } = pointer.current;
    const rect = modelsPane.current?.getBoundingClientRect();
    if (prev && cur && rect && aimsAt(prev, cur, rect)) {
      const retry = () => {
        const p = pointer.current;
        // Still moving toward the models: wait again; resting or turning away: switch.
        if (p.prev && p.cur && (p.prev.x !== p.cur.x || p.prev.y !== p.cur.y) && aimsAt(p.prev, p.cur, rect)) {
          pointer.current.prev = p.cur;
          aimTimer.current = setTimeout(retry, AIM_DELAY_MS);
        } else setFocused(id);
      };
      aimTimer.current = setTimeout(retry, AIM_DELAY_MS);
      return;
    }
    setFocused(id);
  };
  const label = modelLabel(providers, value, t);
  const saved = useApp((s) => s.settings?.favoriteModels ?? NO_FAVORITES);
  const favorites = favoriteEntries(saved, providers);
  const active = providers.find((p) => p.id === value.providerId);
  const current = active && pickerModel(active.models, value.model ?? "");
  const currentPinned = favorites.some((f) => f.model === current);
  const pane = focused ?? (currentPinned ? FAVORITES : value.providerId);
  const onFavorites = pane === FAVORITES && favorites.length > 0;
  const shown = providers.find((p) => p.id === (pane === FAVORITES ? value.providerId : pane)) ?? providers[0];

  const agentRow = (id: string) => ({
    "data-active": (onFavorites ? id === FAVORITES : id === shown?.id) || undefined,
    onMouseEnter: () => hoverAgent(id),
    onFocus: () => setFocused(id),
    onClick: (e: MouseEvent) => {
      cancelAim();
      flushSync(() => setFocused(id));
      // From the keyboard (Enter or Space), go on to this agent's models.
      if (e.detail === 0) listEntry(models.current)?.focus();
    },
    className: cx(
      "flex w-full items-center gap-2.5 rounded-item yume-item px-2.5 py-2 text-left",
      // The focused agent is the active one (onFocus): only one row ever looks highlighted.
      (onFavorites ? id === FAVORITES : id === shown?.id) ? "bg-cloud-line" : "hover:bg-cloud-line/60",
    ),
  });

  const modelRow = (provider: ProviderInfo, model: ModelOption, hint?: string) => (
    <ModelRow
      key={`${provider.id}:${model.id}`}
      providerId={term || onFavorites ? provider.id : undefined}
      model={model.id ? model : { ...model, label: model.resolved ? model.hint || model.resolved : t.welcome.configured }}
      hint={[term || onFavorites ? provider.label : "", model.resolved || model.id || model.hint].filter(Boolean).join(" · ") || hint}
      checked={model === current}
      pinned={isFavorite(saved, provider, model)}
      onPick={() => {
        onChange({ providerId: provider.id, model: model.resolved || model.id || null });
        setOpen(false);
      }}
      onPin={() => {
        // The list on show stays put: pinning the current model must not jump to Favorites.
        setFocused(pane);
        void updateSettings({ favoriteModels: toggleFavorite(saved, provider, model) }).catch(() => {});
      }}
    />
  );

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
          compact && "group-data-[tight~=agent]/bar:hidden",
        )}
      >
        {value.providerId && <AgentMark id={value.providerId} />}
        {/* The agent's name is only cut once the model is gone and nothing else can give way. */}
        <span className="shrink-0 font-medium text-ink group-data-[tight~=model]/bar:shrink group-data-[tight~=model]/bar:truncate">{label.provider}</span>
        <span className="min-w-0 truncate text-ink-soft group-data-[tight~=model]/bar:hidden">
          {compactModel(label.provider, label.model)}
        </span>
        <IconChevron width={16} height={16} className={cx("shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />
      </button>

      <Popover
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        width={480}
        height={HEIGHT}
        prefer={prefer}
        label={t.models.picker}
      >
        <input type="search" value={query} placeholder={t.sidebar.search} aria-label={t.sidebar.search}
          className="w-full shrink-0 border-b border-cloud-line bg-cloud px-4 py-3 text-sm text-ink outline-none focus:border-sky"
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || (term && e.key === "Enter" && !e.nativeEvent.isComposing)) {
              e.preventDefault();
              const first = models.current?.querySelector<HTMLButtonElement>('[role="option"]');
              if (e.key === "Enter" && !custom) first?.click();
              else first?.focus();
            }
          }} />
        {term ? (
          <div ref={models} role="listbox" aria-label={t.models.picker} className="yume-scroll min-h-0 flex-1 overflow-y-auto p-2">
            {matches.map(({ provider, model }) => modelRow(provider, model))}
            {custom && installed.map((p) => (
              <button type="button" role="option" aria-selected={false} key={p.id}
                className="flex w-full items-center gap-2 rounded-item px-3 py-2 text-sm hover:bg-cloud-line"
                onClick={() => { onChange({ providerId: p.id, model: query.trim() }); setOpen(false); }}>
                <AgentMark id={p.id} /> {p.label} <code className="truncate">+ {query.trim()}</code>
              </button>
            ))}
            {!matches.length && !custom && <p className="p-3 text-sm text-ink-mute">{t.welcome.emptyModels}</p>}
          </div>
        ) : (
        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[190px_minmax(0,1fr)] phone:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="flex min-h-0 min-w-0 flex-col border-r border-cloud-line bg-cloud">
          <ul
            className="yume-scroll min-h-0 flex-1 overflow-y-auto p-1.5"
            role="listbox"
            aria-label={t.models.agents}
            onMouseMove={(e) => {
              pointer.current = { prev: pointer.current.cur, cur: { x: e.clientX, y: e.clientY } };
            }}
            onMouseLeave={() => {
              pointer.current = { prev: null, cur: null };
            }}
          >
            {favorites.length > 0 && (
              <li role="presentation" className="mb-1 border-b border-cloud-line pb-1">
                <button type="button" role="option" aria-selected={currentPinned} {...agentRow(FAVORITES)}>
                  <IconStar filled width={14} height={14} className="-mx-[3px] shrink-0 text-glow" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{t.models.favorites}</span>
                  <span className="text-xs text-ink-mute">{favorites.length}</span>
                </button>
              </li>
            )}
            {providers.map((p, i) => {
              const ready = i < installed.length;
              return (
                <li key={p.id} role="presentation" className={cx(i > 0 && i === installed.length && "mt-1 border-t border-cloud-line pt-1")}>
                  <button type="button" role="option" aria-selected={value.providerId === p.id && !currentPinned} title={statusText(p, t)} {...agentRow(p.id)}>
                    <AgentMark id={p.id} />
                    <span className={cx("min-w-0 flex-1 truncate text-sm font-medium", ready ? "text-ink" : "text-ink-mute")}>{p.label}</span>
                    <span className={cx("-ml-1 size-1.5 shrink-0 rounded-full", ready ? "bg-leaf" : "bg-cloud-shade")} aria-hidden />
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
            className="m-1.5 mt-0 flex items-center gap-2 rounded-item yume-item px-2.5 py-1.5 text-left text-xs text-ink-mute hover:bg-cloud-line hover:text-ink"
          >
            <IconSettings width={14} height={14} />
            {t.models.manage}
          </button>
          </div>

          {/* Only the shown agent's models, scrolling inside the fixed height of the panel.
              The gutter is kept on both edges so rows stay centered with or without a scrollbar. */}
          {shown && (
            <div ref={modelsPane} onMouseEnter={cancelAim} className="flex min-h-0 min-w-0 flex-col">
              {onFavorites || shown.availability.state === "ready" ? (
                <div
                  ref={models}
                  className="yume-scroll min-h-0 min-w-0 flex-1 overflow-y-auto px-0.5 py-1.5 [scrollbar-gutter:stable_both-edges]"
                  role="listbox"
                  aria-label={onFavorites ? t.models.favorites : t.models.modelsOf(shown.label)}
                >
                  {onFavorites ? favorites.map((f) => modelRow(f.provider, f.model, f.provider.label)) : pickerModels(shown.models).map((m) => modelRow(shown, m, m.hint))}
                </div>
              ) : (
                <SetupHint provider={shown} />
              )}
            </div>
          )}
        </div>
        )}
      </Popover>
    </>
  );
}

/** A model, and the star that pins it (F from the keyboard). */
function ModelRow({
  providerId,
  model,
  hint,
  checked,
  pinned,
  onPick,
  onPin,
}: {
  providerId?: string;
  model: ModelOption;
  hint?: string;
  checked: boolean;
  pinned: boolean;
  onPick: () => void;
  onPin: () => void;
}) {
  const t = useT();
  const pinLabel = pinned ? t.models.unpin(model.label) : t.models.pin(model.label);
  return (
    <div role="presentation" className="group/model relative">
      <button
        type="button"
        role="option"
        aria-selected={checked}
        aria-keyshortcuts="F"
        title={hint ? `${model.label}\n${hint}` : model.label}
        onClick={onPick}
        onKeyDown={(e) => {
          if (e.key.toLowerCase() !== "f" || e.ctrlKey || e.metaKey || e.altKey) return;
          e.preventDefault();
          onPin();
        }}
        className={cx(
          "flex w-full min-w-0 items-center gap-3 rounded-item yume-item py-2 pr-10 pl-2.5 text-left",
          checked ? "bg-sky text-white" : "text-ink hover:bg-cloud-line focus-visible:bg-cloud-line",
        )}
      >
        {providerId && <AgentMark id={providerId} />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{model.label}</span>
          {hint && <span className={cx("line-clamp-2 text-xs break-words", checked ? "text-white/85" : "text-ink-mute")}>{hint}</span>}
        </span>
        {/* In the place of the star, until the star shows. */}
        {checked && (
          <IconCheck
            width={16}
            height={16}
            className={cx("shrink-0", !pinned && "-mr-6.5 transition-opacity group-focus-within/model:opacity-0 group-hover/model:opacity-0 pointer-coarse:opacity-0")}
          />
        )}
      </button>
      <button
        type="button"
        tabIndex={-1}
        // The focus stays on the model, so the arrows go on from there.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPin}
        aria-pressed={pinned}
        aria-label={pinLabel}
        title={`${pinLabel} (F)`}
        className={cx(
          "yume-press absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-icon transition-opacity",
          checked ? "hover:bg-white/15" : "hover:bg-cloud-shade",
          pinned ? "text-glow" : cx("opacity-0 group-focus-within/model:opacity-100 group-hover/model:opacity-100 pointer-coarse:opacity-100", checked ? "text-white/75" : "text-ink-mute"),
        )}
      >
        <IconStar filled={pinned} width={16} height={16} />
      </button>
    </div>
  );
}

function SetupHint({ provider }: { provider: ProviderInfo }) {
  const t = useT();
  const setup = providerSetup(provider.availability, t);
  if (!setup) return null;
  return (
    <div className="yume-scroll min-h-0 space-y-3 overflow-y-auto p-4 text-sm">
      <p className="font-medium text-ink">{setup.title}</p>
      {setup.hint && <p className="text-xs text-ink-soft">{setup.hint}</p>}
      {setup.command && <InstallCommand command={setup.command} />}
      {canBeFixed(provider.availability) && <CheckProviders />}
    </div>
  );
}
