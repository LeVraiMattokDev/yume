import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../../i18n/index.ts";
import { IconCheck, IconChevron } from "../icons.tsx";
import { Popover } from "../Popover.tsx";
import { AgentMark } from "../AgentMark.tsx";

/** Which agents the screen counts. Taking the last one off brings them all back, so it is never empty. */
export function AgentFilter({ agents, hidden, onChange }: { agents: { id: string; name: string }[]; hidden: string[]; onChange: (hidden: string[]) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shown = agents.filter((a) => !hidden.includes(a.id));
  const all = shown.length === agents.length;

  const toggle = (id: string) => {
    const next = hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
    onChange(agents.every((a) => next.includes(a.id)) ? [] : next);
  };
  const row = (key: string, checked: boolean, onClick: () => void, mark: React.ReactNode, label: string) => (
    <li key={key} role="presentation">
      <button
        type="button"
        role="option"
        aria-selected={checked}
        onClick={onClick}
        className="yume-item flex w-full items-center gap-2.5 rounded-item px-2.5 py-2 text-left text-sm font-medium text-ink outline-none hover:bg-cloud-line focus-visible:bg-cloud-line"
      >
        {mark}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <IconCheck width={15} height={15} className={cx("shrink-0 text-sky-ink", !checked && "invisible")} />
      </button>
    </li>
  );

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="yume-press flex min-w-0 items-center gap-1.5 rounded-chip px-2.5 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink"
      >
        <span className="truncate">{all ? t.usage.allAgents : shown.length === 1 ? shown[0]!.name : t.usage.someAgents(shown.length)}</span>
        <IconChevron width={13} height={13} className="shrink-0 text-ink-mute" />
      </button>
      <Popover anchor={button} open={open} onClose={() => setOpen(false)} width={240} prefer="down" label={t.usage.agents}>
        <ul role="listbox" aria-multiselectable aria-label={t.usage.agents} className="yume-scroll min-h-0 overflow-y-auto p-1.5">
          {row("all", all, () => onChange([]), null, t.usage.allAgents)}
          <li role="presentation" className="mx-2.5 my-1 h-px bg-cloud-line" />
          {agents.map((a) => row(a.id, !hidden.includes(a.id), () => toggle(a.id), <AgentMark id={a.id} size={20} />, a.name))}
        </ul>
      </Popover>
    </>
  );
}
