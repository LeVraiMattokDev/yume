import { useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { displayPath } from "../lib/paths.ts";
import { NO_PROJECT, isNoProject, selectProject, setWorkspace, useApp, type Draft } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { IconBranch, IconCheck, IconChevron, IconFolder, IconHome, IconPlus } from "./icons.tsx";
import { Moon } from "./Moon.tsx";
import { Popover } from "./Popover.tsx";
import { ProjectForm } from "./ProjectForm.tsx";
import { Segmented } from "./Segmented.tsx";

/**
 * New thread home: lots of sky, the moon, where the thread runs (the project, then its folder
 * or a worktree), and the floating composer for what to do.
 */
export function Welcome({ pickerOpen }: { pickerOpen?: boolean }) {
  const t = useT();
  const draft = useApp((s) => s.draft);
  const noProject = useApp((s) => isNoProject(s));

  return (
    <section className="flex h-full flex-col items-center justify-center px-6 pb-[8vh]">
      <Moon size={112} floating />
      <h1 className="mt-6 text-center font-display text-3xl font-normal text-white">{t.welcome.prompt}</h1>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <TargetPicker />
        {!noProject && <WorkspaceToggle value={draft.workspace} onChange={setWorkspace} />}
      </div>
      <div className="mt-6 w-full max-w-[680px]">
        <Composer selection={draft} mode={draft.mode} effort={draft.effort} running={false} pickerOpen={pickerOpen} autoFocus hero />
      </div>
    </section>
  );
}

/** Where the new thread works in its project: the folder itself, or an isolated git worktree. */
function WorkspaceToggle({ value, onChange }: { value: Draft["workspace"]; onChange: (v: Draft["workspace"]) => void }) {
  const t = useT();
  const options = [
    { id: "root" as const, label: t.common.local, title: t.composer.projectFolder, Icon: IconFolder },
    { id: "worktree" as const, label: t.common.worktree, title: t.composer.isolatedBranch, Icon: IconBranch },
  ];
  return (
    <Segmented
      label={t.composer.workspace}
      value={value}
      tone="float"
      options={options.map(({ id, label, title, Icon }) => ({ id, label, title, icon: <Icon /> }))}
      onChange={onChange}
    />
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
        className={cx(
          "yume-press flex h-[34px] items-center gap-1.5 rounded-full bg-cloud/95 pr-3 pl-3.5 text-sm whitespace-nowrap shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-colors hover:bg-cloud hover:text-ink",
          open ? "bg-cloud text-ink" : "text-ink-soft",
        )}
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
      className="flex w-full items-center gap-2.5 rounded-chip px-2.5 py-2 text-left text-ink -outline-offset-2 hover:bg-cloud-line focus-visible:bg-cloud-line"
    >
      <span className="shrink-0 text-ink-mute">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {hint && <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-mute">{hint}</span>}
      {checked && <IconCheck width={15} height={15} className="shrink-0 text-sky-ink" />}
    </button>
  );
}
