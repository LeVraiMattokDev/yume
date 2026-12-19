import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { displayPath } from "../lib/paths.ts";
import { NO_PROJECT, isNoProject, selectProject, useApp } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { IconCheck, IconChevron, IconFolder, IconHome, IconPlus } from "./icons.tsx";
import { Moon } from "./Moon.tsx";
import { Popover } from "./Popover.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

/** New thread home: lots of sky, the moon, where the thread runs, and the floating composer. */
export function Welcome({ pickerOpen }: { pickerOpen?: boolean }) {
  const t = useT();
  const draft = useApp((s) => s.draft);

  return (
    <section className="flex h-full flex-col items-center justify-center px-6 pb-[8vh]">
      <Moon size={112} floating />
      <h1 className="mt-6 text-center text-2xl font-light text-white">{t.welcome.prompt}</h1>
      <TargetPicker />
      <div className="mt-7 w-full max-w-[680px]">
        <Composer selection={draft} mode={draft.mode} effort={draft.effort} workspace={draft.workspace} running={false} pickerOpen={pickerOpen} autoFocus />
      </div>
    </section>
  );
}

/** Where the new thread runs: no project (the default folder) or one of the projects. */
function TargetPicker() {
  const t = useT();
  const projects = useApp((s) => s.projects);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const noProject = useApp((s) => isNoProject(s));
  const scratchDir = useApp((s) => s.projects.find((p) => p.scratch)?.path ?? s.settings?.scratchDir ?? null);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const real = projects.filter((p) => !p.scratch);
  const current = noProject ? null : real.find((p) => p.id === activeProjectId);

  const choose = (id: string) => {
    selectProject(id);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => {
          setAdding(false);
          setOpen((v) => !v);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.welcome.target}
        title={current?.path ?? scratchDir ?? undefined}
        className="mt-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-sm text-white/75 transition-colors hover:bg-white/12 hover:text-white"
      >
        {current ? <IconFolder width={15} height={15} /> : <IconHome width={15} height={15} />}
        {current?.name ?? t.welcome.noProject}
        <IconChevron width={15} height={15} className={cx("transition-transform", open && "rotate-180")} />
      </button>

      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} width={300} prefer="down" align="start" label={t.welcome.target}>
        <div className="yume-scroll min-h-0 overflow-y-auto p-1.5 text-sm" role="listbox" aria-label={t.welcome.target}>
          <Choice
            icon={<IconHome width={16} height={16} />}
            label={t.welcome.noProject}
            hint={scratchDir ? displayPath(scratchDir, homeDir) : "~"}
            title={scratchDir ?? undefined}
            checked={noProject}
            onClick={() => choose(NO_PROJECT)}
          />
          {real.length > 0 && <div className="my-1 border-t border-cloud-line" />}
          {real.map((p) => (
            <Choice key={p.id} icon={<IconFolder width={16} height={16} />} label={p.name} title={p.path} checked={p.id === current?.id} onClick={() => choose(p.id)} />
          ))}
          <div className="my-1 border-t border-cloud-line" />
          {adding ? (
            <div className="p-1.5">
              <ProjectForm
                onDone={() => {
                  setAdding(false);
                  setOpen(false);
                }}
              />
            </div>
          ) : (
            <Choice icon={<IconPlus width={16} height={16} />} label={t.sidebar.addProject} checked={false} onClick={() => setAdding(true)} />
          )}
        </div>
      </Popover>
    </>
  );
}

function Choice({
  icon,
  label,
  hint,
  title,
  checked,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  title?: string;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      onClick={onClick}
      title={title}
      className="flex w-full items-center gap-2.5 rounded-[var(--radius-chip)] px-2.5 py-2 text-left text-ink outline-none hover:bg-cloud-line focus-visible:bg-cloud-line"
    >
      <span className="shrink-0 text-ink-mute">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {hint && <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-mute">{hint}</span>}
      {checked && <IconCheck width={15} height={15} className="shrink-0 text-sky-ink" />}
    </button>
  );
}
