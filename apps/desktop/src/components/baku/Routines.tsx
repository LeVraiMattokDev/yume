import { useEffect, useState, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { ROUTINE_MIN_MINUTES, type Baku, type BakuRoutine, type RoutineTrigger } from "@yume/protocol";
import { useLocale, useT, type Messages } from "../../i18n/index.ts";
import { interval, moment, triggerText, weekdays } from "../../lib/baku.ts";
import { normalizeUrl } from "../../lib/browser-url.ts";
import { useDraft } from "../../lib/use-draft.ts";
import { attempt, call, onDaemonEvent, useApp } from "../../state/store.ts";
import { openMenuFrom } from "../ContextMenu.tsx";
import { Field, FIELD } from "../Field.tsx";
import { IconMore, IconPencil, IconPlay, IconPlus, IconTrash } from "../icons.tsx";
import { Toggle } from "../Modal.tsx";
import { Segmented } from "../Segmented.tsx";
import { Empty, FieldGroup, leaveField } from "./fields.tsx";
import { useHere } from "./parts.tsx";

/** What a Baku does on its own, and when. */
export function Routines({ baku }: { baku: Baku }) {
  const t = useT();
  const [routines, setRoutines] = useState<BakuRoutine[] | null>(null);
  /** The routine being edited; "new" for one that does not exist yet. */
  const [editing, setEditing] = useDraft<string | null>(`${baku.id}:editing`, () => null);
  const connected = useApp((s) => s.connection.state === "open");
  const here = useHere();

  useEffect(() => {
    if (!connected) return;
    const off = onDaemonEvent((e) => {
      if (e.type === "baku.routines" && e.bakuId === baku.id) setRoutines(e.routines);
    });
    attempt(call("bakus.routines", { bakuId: baku.id }).then(setRoutines));
    return off;
  }, [baku.id, connected]);

  const close = () => setEditing(null);

  return (
    <div className="yume-scroll h-full overflow-y-auto px-5 py-5">
      {editing === "new" ? (
        <Editor bakuId={baku.id} onClose={close} />
      ) : (
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="yume-press flex w-full items-center justify-center gap-1.5 rounded-control border border-dashed border-cloud-shade py-2.5 text-sm font-medium text-ink-soft hover:border-sky hover:text-sky-ink"
        >
          <IconPlus width={17} height={17} />
          {t.baku.routine.add}
        </button>
      )}
      {routines?.length === 0 && editing !== "new" && <Empty baku={baku} title={t.baku.routine.empty} text={t.baku.routine.emptyHint(baku.name)} />}
      <ul className="mt-4 space-y-2.5">
        {routines?.map((routine) =>
          editing === routine.id ? (
            <li key={routine.id}>
              <Editor bakuId={baku.id} routine={routine} onClose={close} />
            </li>
          ) : (
            <li key={routine.id}>
              <Card routine={routine} onEdit={() => setEditing(routine.id)} />
            </li>
          ),
        )}
      </ul>
      {!here && routines?.some((r) => r.trigger.kind === "daily") && <p className="mt-4 text-xs text-ink-mute">{t.baku.routine.clock}</p>}
    </div>
  );
}

const outcomeText = (outcome: string, t: Messages) => (t.baku.routine.outcome as Record<string, string>)[outcome] ?? outcome;

function Card({ routine, onEdit }: { routine: BakuRoutine; onEdit: () => void }) {
  const t = useT();
  const locale = useLocale();
  const { id: routineId, bakuId, title, prompt, trigger, enabled } = routine;
  const run = () => attempt(call("bakus.runRoutine", { bakuId, routineId }, 60_000));
  const icon = { width: 16, height: 16 };
  const last = routine.lastAt && routine.lastOutcome && t.baku.routine.last(moment(routine.lastAt, locale), outcomeText(routine.lastOutcome, t));
  // "Every day at 9:00 AM" says when it runs next, and so does the time of a single run.
  const told = trigger.kind === "once" || (trigger.kind === "daily" && !trigger.days);
  const next = routine.nextAt && !told && t.baku.routine.next(moment(routine.nextAt, locale));
  const soon = enabled ? next : t.baku.routine.paused;

  return (
    <article className="yume-enter rounded-control bg-cloud-warm px-4 py-3 ring-1 ring-cloud-shade">
      <div className="flex items-center gap-3">
        <h3 title={title} className={cx("min-w-0 flex-1 truncate text-sm font-medium", !enabled && "text-ink-mute")}>{title}</h3>
        <button
          type="button"
          aria-label={t.baku.actionsFor(title)}
          onClick={(e) =>
            openMenuFrom(e.currentTarget, title, [
              { id: "run", label: t.baku.routine.run, icon: <IconPlay {...icon} />, onSelect: run },
              { id: "edit", label: t.baku.routine.edit, icon: <IconPencil {...icon} />, onSelect: onEdit },
              { id: "sep", separator: true },
              { id: "delete", label: t.common.delete, icon: <IconTrash {...icon} />, danger: true, confirm: t.sidebar.deleteConfirm, onSelect: () => attempt(call("bakus.deleteRoutine", { bakuId, routineId })) },
            ])
          }
          className="yume-press grid size-7 shrink-0 place-items-center rounded-chip text-ink-mute hover:bg-cloud-line hover:text-ink data-[menu-open]:bg-cloud-line"
        >
          <IconMore width={16} height={16} />
        </button>
        <Toggle label={t.baku.routine.enable(title)} checked={enabled} onChange={(on) => attempt(call("bakus.saveRoutine", { bakuId, routineId, title, prompt, trigger, enabled: on }))} />
      </div>
      <p className="mt-0.5 text-sm text-ink-soft">{triggerText(trigger, t, locale)}</p>
      <p className="mt-1.5 line-clamp-2 text-xs text-ink-mute wrap-anywhere">{prompt}</p>
      {(soon || last) && (
        <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-ink-mute">
          {soon && <span>{soon}</span>}
          {last && (
            <span title={last} className="min-w-0 truncate">
              {last}
            </span>
          )}
        </p>
      )}
    </article>
  );
}

type Kind = RoutineTrigger["kind"];
const KINDS: Kind[] = ["daily", "every", "watch", "once"];
const FREQUENCIES = [ROUTINE_MIN_MINUTES, 15, 30, 60, 120, 360, 720, 1440];

const two = (n: number) => String(n).padStart(2, "0");
const dateOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** The fields of a trigger, each kept while another kind is tried. */
function fieldsOf(trigger: RoutineTrigger | undefined) {
  const once = new Date(trigger?.kind === "once" ? trigger.at : Date.now() + 86_400_000);
  return {
    kind: trigger?.kind ?? ("daily" as Kind),
    time: trigger?.kind === "daily" ? trigger.time : trigger?.kind === "once" ? `${two(once.getHours())}:${two(once.getMinutes())}` : "08:00",
    days: trigger?.kind === "daily" && trigger.days ? trigger.days : [0, 1, 2, 3, 4, 5, 6],
    date: dateOf(once),
    minutes: trigger?.kind === "every" || trigger?.kind === "watch" ? trigger.minutes : 60,
    url: trigger?.kind === "watch" ? trigger.url : "",
  };
}

/** Null while something is missing, or in the past. */
function triggerOf(f: ReturnType<typeof fieldsOf>): RoutineTrigger | null {
  switch (f.kind) {
    case "daily":
      return f.time && f.days.length ? { kind: "daily", time: f.time, days: f.days.length === 7 ? null : [...f.days].sort((a, b) => a - b) } : null;
    case "every":
      return { kind: "every", minutes: f.minutes };
    case "once": {
      const at = new Date(`${f.date}T${f.time}`).getTime();
      return at > Date.now() ? { kind: "once", at } : null;
    }
    case "watch": {
      const url = normalizeUrl(f.url);
      return url ? { kind: "watch", url, minutes: f.minutes } : null;
    }
  }
}

function Editor({ bakuId, routine, onClose }: { bakuId: string; routine?: BakuRoutine; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [form, setForm, forget] = useDraft(`${bakuId}:routine:${routine?.id ?? "new"}`, () => ({ title: routine?.title ?? "", prompt: routine?.prompt ?? "", ...fieldsOf(routine?.trigger) }));
  const { title, prompt, ...when } = form;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = triggerOf(when);
  const ready = Boolean(prompt.trim() && trigger) && !busy;
  const change = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const { frequency, kinds, time, past, notAPage } = t.baku.routine;
  const problem = trigger ? null : when.kind === "once" && when.date && when.time ? past : when.kind === "watch" && when.url.trim() ? notAPage : null;
  const close = () => {
    forget();
    onClose();
  };

  const save = async () => {
    if (!ready || !trigger) return;
    setBusy(true);
    setError(null);
    try {
      await call("bakus.saveRoutine", {
        bakuId,
        ...(routine ? { routineId: routine.id } : {}),
        // Without a title, the beginning of what it does stands for it.
        title: title.trim() || shorten(prompt),
        prompt: prompt.trim(),
        trigger,
        enabled: routine?.enabled ?? true,
      });
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="yume-unfold space-y-4 rounded-control bg-cloud-warm p-4 ring-1 ring-cloud-shade"
    >
      <Field label={t.baku.routine.prompt}>
        <textarea
          value={prompt}
          onChange={(e) => change({ prompt: e.target.value })}
          onKeyDown={leaveField}
          autoFocus
          rows={3}
          maxLength={8000}
          placeholder={t.baku.routine.promptHint}
          className={cx(FIELD, "yume-scroll block resize-none leading-relaxed")}
        />
      </Field>
      <Field label={t.baku.routine.title}>
        <input value={title} onChange={(e) => change({ title: e.target.value })} onKeyDown={leaveField} maxLength={80} placeholder={shorten(prompt)} className={FIELD} />
      </Field>
      <FieldGroup label={t.baku.routine.when}>
        <div className="flex flex-col gap-3">
          <div className="-m-1 overflow-x-auto p-1 [scrollbar-width:none]">
            <Segmented<Kind> label={t.baku.routine.when} value={when.kind} onChange={(kind) => change({ kind })} options={KINDS.map((id) => ({ id, label: kinds[id] }))} />
          </div>
          {when.kind === "watch" && (
            <input value={when.url} onChange={(e) => change({ url: e.target.value })} onKeyDown={leaveField} inputMode="url" spellCheck={false} aria-label={t.baku.routine.page} placeholder="https://" className={FIELD} />
          )}
          {when.kind === "every" || when.kind === "watch" ? (
            <Chips label={frequency}>
              {[...new Set([...FREQUENCIES, when.minutes])]
                .sort((a, b) => a - b)
                .map((minutes) => (
                  <Chip key={minutes} on={minutes === when.minutes} onClick={() => change({ minutes })}>
                    {t.baku.routine.every(...interval(minutes))}
                  </Chip>
                ))}
            </Chips>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {when.kind === "once" && <input type="date" value={when.date} min={dateOf(new Date())} onChange={(e) => change({ date: e.target.value })} aria-label={t.baku.routine.date} className={cx(FIELD, "w-auto!")} />}
              <input type="time" value={when.time} onChange={(e) => change({ time: e.target.value })} aria-label={time} className={cx(FIELD, "w-auto!")} />
              {when.kind === "daily" && (
                <Chips label={t.baku.routine.days}>
                  {/* The week starts on Monday. */}
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                    <Chip
                      key={day}
                      on={when.days.includes(day)}
                      onClick={() => change({ days: when.days.includes(day) ? when.days.filter((d) => d !== day) : [...when.days, day] })}
                    >
                      {weekdays(locale)[day]}
                    </Chip>
                  ))}
                </Chips>
              )}
            </div>
          )}
          {problem && <p className="text-xs text-ember-ink">{problem}</p>}
        </div>
      </FieldGroup>
      {error && (
        <p role="alert" className="text-xs text-ember-ink">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={close} className="yume-press rounded-chip px-3 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink">
          {t.common.cancel}
        </button>
        <button type="submit" disabled={!ready} className="yume-press rounded-chip bg-sky px-4 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          {t.common.save}
        </button>
      </div>
    </form>
  );
}

const shorten = (text: string) => {
  const line = text.trim().split("\n")[0]!;
  return line.length > 48 ? `${line.slice(0, 47).trimEnd()}…` : line;
};

function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {children}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx("yume-press rounded-full px-2.5 py-1 text-xs font-medium ring-1", on ? "bg-sky/12 text-sky-ink ring-sky/40" : "text-ink-mute ring-cloud-shade hover:bg-cloud-line hover:text-ink")}
    >
      {children}
    </button>
  );
}
