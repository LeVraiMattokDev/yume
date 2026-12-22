import type { KeyboardEvent, ReactNode } from "react";
import { cx } from "@yume/ui";
import { BAKU_COATS, BAKU_MARKS, type Baku, type BakuLook, type BakuTrust } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { freeName, type BakuMood } from "../../lib/baku.ts";
import { getBakus } from "../../state/bakus.ts";
import { Field, FIELD } from "../Field.tsx";
import { IconDice } from "../icons.tsx";
import { onRadioKey, Segmented } from "../Segmented.tsx";
import { COATS, MarkDot } from "./BakuFace.tsx";
import { BakuFigure } from "./BakuFigure.tsx";
import { DreamSky } from "./parts.tsx";

/** What the user decides about a Baku, when making it and later in its settings. */
export interface BakuTraits {
  name: string;
  look: BakuLook;
  job: string;
  trust: BakuTrust;
}

/** Escape leaves the field and stops there: in a room it would stop the Baku. */
export function leaveField(e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
  if (e.key !== "Escape" || e.currentTarget.closest('[role="dialog"]')) return;
  e.preventDefault();
  e.currentTarget.blur();
}

/** A label over several controls: `Field` would hand its clicks to the first one. */
export function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-xs font-medium text-ink-soft">{label}</p>
      {children}
    </div>
  );
}

/** A panel with nothing in it yet. */
export function Empty({ baku, title, text }: { baku: Baku; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <BakuFigure look={baku.look} mood="asleep" size={132} className="text-ink-mute" />
      <p className="mt-3 font-display text-lg font-medium">{title}</p>
      <p className="mt-1 max-w-[42ch] text-sm text-ink-mute">{text}</p>
    </div>
  );
}

/** Portrait, name, coat and mark: every change shows on the portrait. */
export function LookFields({ traits, onChange, mood = "awake", autoFocus }: { traits: BakuTraits; onChange: (patch: Partial<BakuTraits>) => void; mood?: BakuMood; autoFocus?: boolean }) {
  const t = useT();
  const { name, look } = traits;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
      <div className="relative grid size-36 shrink-0 place-items-center overflow-hidden rounded-panel text-white">
        <DreamSky coat={look.coat} />
        <BakuFigure look={look} mood={mood} size={124} curious />
      </div>
      <div className="min-w-[15rem] flex-1 space-y-3">
        <div className="relative">
          <input
            value={name}
            onChange={(e) => onChange({ name: e.target.value })}
            onKeyDown={leaveField}
            maxLength={40}
            aria-label={t.baku.fields.name}
            placeholder={t.baku.fields.name}
            data-autofocus={autoFocus ? "" : undefined}
            spellCheck={false}
            className={cx(FIELD, "pr-11 font-display text-lg!")}
          />
          <button
            type="button"
            onClick={() => onChange({ name: freeName([name, ...(getBakus().bakus ?? []).map((b) => b.name)]) })}
            aria-label={t.baku.fields.otherName}
            title={t.baku.fields.otherName}
            className="yume-press absolute inset-y-1 right-1 grid w-9 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink"
          >
            <IconDice width={18} height={18} />
          </button>
        </div>
        <Choices label={t.baku.fields.coat} ids={BAKU_COATS} value={look.coat} name={(id) => t.baku.coats[id]} onChange={(coat) => onChange({ look: { ...look, coat } })}>
          {(id) => <span className="size-6 rounded-full" style={{ backgroundColor: COATS[id].base }} />}
        </Choices>
        <Choices label={t.baku.fields.mark} ids={BAKU_MARKS} value={look.mark} name={(id) => t.baku.marks[id]} onChange={(mark) => onChange({ look: { ...look, mark } })}>
          {(id) => <MarkDot look={{ coat: look.coat, mark: id }} />}
        </Choices>
      </div>
    </div>
  );
}

function Choices<T extends string>({
  label,
  ids,
  value,
  name,
  onChange,
  children,
}: {
  label: string;
  ids: readonly T[];
  value: T;
  name: (id: T) => string;
  onChange: (id: T) => void;
  children: (id: T) => ReactNode;
}) {
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={(e) => onRadioKey(e, ids, value, onChange)} className="-ml-1 flex flex-wrap gap-0.5">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={id === value}
          aria-label={name(id)}
          title={name(id)}
          data-radio={id}
          tabIndex={id === value ? 0 : -1}
          onClick={() => onChange(id)}
          className={cx("yume-press grid size-8 place-items-center rounded-full", id === value ? "ring-2 ring-sky ring-inset" : "hover:bg-cloud-line")}
        >
          {children(id)}
        </button>
      ))}
    </div>
  );
}

export function JobField({ value, onChange, rows = 4 }: { value: string; onChange: (job: string) => void; rows?: number }) {
  const t = useT();
  return (
    <Field label={t.baku.fields.job}>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={leaveField}
        rows={rows}
        maxLength={8000}
        placeholder={t.baku.fields.jobHint}
        className={cx(FIELD, "yume-scroll block resize-none leading-relaxed")}
      />
    </Field>
  );
}

/** A choice with what it means, its control on the right or below when there is no room. */
export function Choice({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-[14rem] flex-1">
        <p className="text-sm font-medium text-ink">{label}</p>
        <p className="text-xs text-ink-mute">{hint}</p>
      </div>
      {children}
    </div>
  );
}

export function TrustField({ value, onChange }: { value: BakuTrust; onChange: (trust: BakuTrust) => void }) {
  const t = useT();
  const { label, careful, free } = t.baku.trust;
  return (
    <Choice label={label} hint={t.baku.trust[value].hint}>
      <Segmented
        label={label}
        value={value}
        options={[
          { id: "careful", label: careful.label },
          { id: "free", label: free.label },
        ]}
        onChange={onChange}
      />
    </Choice>
  );
}
