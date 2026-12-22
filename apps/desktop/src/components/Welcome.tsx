import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { displayPath } from "../lib/paths.ts";
import { sendToLineup, setLineup, startLineup } from "../state/compare.ts";
import { NO_PROJECT, attempt, checkProjectGit, isNoProject, isOldDaemon, selectProject, setMode, setWorkspace, useApp, type Draft } from "../state/store.ts";
import { Perch } from "./baku/Perch.tsx";
import { CompareSetup } from "./CompareSetup.tsx";
import { Composer } from "./Composer.tsx";
import { IconBranch, IconCheck, IconChevron, IconCompare, IconFolder, IconHome, IconPlus } from "./icons.tsx";
import { ModeSelect } from "./ModeSelect.tsx";
import { Popover } from "./Popover.tsx";
import { ProjectForm } from "./ProjectForm.tsx";
import { Segmented } from "./Segmented.tsx";

/**
 * New thread home: lots of sky, where the thread runs (the project, then its folder,
 * a worktree, or one worktree per agent to compare), and the floating composer for what to do.
 */
export function Welcome() {
  const t = useT();
  const draft = useApp((s) => s.draft);
  const noProject = useApp((s) => isNoProject(s));
  const projectId = useApp((s) => s.activeProjectId);
  // false: a folder without git, where a worktree cannot be made; undefined: not known (yet).
  const isRepo = useApp((s) => (s.activeProjectId ? s.projectGit[s.activeProjectId] : undefined));
  const picked = useApp((s) => s.lineup);
  const lineup = noProject || isRepo === false ? null : picked;

  useEffect(() => {
    if (projectId && !noProject) void checkProjectGit(projectId);
  }, [projectId, noProject]);
  useEffect(() => {
    if (isRepo === false && draft.workspace === "worktree") setWorkspace("root");
  }, [isRepo, draft.workspace]);

  return (
    <section className="flex h-full flex-col items-center px-6">
      {/* What comes and goes up there never moves the composer. */}
      <div className="flex w-full flex-[47] flex-col items-center justify-end">
        <h1 className="text-center font-display text-3xl font-normal text-white">{t.welcome.prompt}</h1>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <TargetPicker />
          {!noProject && (
            <WorkspaceToggle
              value={lineup ? "compare" : draft.workspace}
              onChange={(place) => {
                if (place === "compare") return startLineup();
                setLineup(null);
                setWorkspace(place);
              }}
              gitless={isRepo === false}
            />
          )}
        </div>
        {!noProject && (
          <p className="mt-2 text-center text-sm text-white/80">
            {lineup ? t.compare.hint : draft.workspace === "worktree" ? t.composer.worktreeHint : t.composer.localHint}
            {isRepo === false && <span className="text-white/70">. {t.common.worktree}, {t.compare.name}: {t.composer.needsGit}</span>}
          </p>
        )}
        {lineup && <CompareSetup lineup={lineup} />}
        <div className={cx("w-full max-w-[680px]", lineup ? "mt-3" : "mt-6")}>
          <Perch resting />
        </div>
      </div>
      <div className="w-full max-w-[680px] flex-[53]">
        <Composer
          selection={draft}
          mode={draft.mode}
          effort={draft.effort}
          running={false}
          placeholder={lineup ? t.compare.task : undefined}
          autoFocus
          hero
          target={
            lineup
              ? {
                  send: sendToLineup,
                  controls: <ModeSelect value={draft.mode} onChange={(mode) => attempt(setMode(mode))} prefer="down" />,
                  creating: t.compare.creating(lineup.length),
                }
              : undefined
          }
        />
      </div>
    </section>
  );
}

type Place = Draft["workspace"] | "compare";

/** Where the new thread works in its project: the folder itself, an isolated git worktree, or several of them with an agent each. */
function WorkspaceToggle({ value, onChange, gitless }: { value: Place; onChange: (v: Place) => void; gitless: boolean }) {
  const t = useT();
  const old = useApp(isOldDaemon);
  return (
    <Segmented
      label={t.composer.workspace}
      value={value}
      tone="float"
      options={[
        { id: "root", label: t.common.local, title: t.composer.projectFolder, icon: <IconFolder /> },
        { id: "worktree", label: t.common.worktree, title: gitless ? t.composer.needsGit : t.composer.isolatedBranch, icon: <IconBranch />, disabled: gitless },
        ...(old ? [] : [{ id: "compare" as const, label: t.compare.name, title: gitless ? t.composer.needsGit : t.compare.lineup, icon: <IconCompare />, disabled: gitless }]),
      ]}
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
  const addRow = useRef<HTMLButtonElement>(null);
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
        aria-expanded={open && !adding}
        aria-label={t.welcome.targetOf(current?.name ?? t.welcome.noProject)}
        title={current?.path ?? scratchDir ?? undefined}
        className={cx(
          "yume-press flex h-[34px] items-center gap-1.5 rounded-full bg-cloud/95 pr-3 pl-3.5 text-sm whitespace-nowrap shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-colors hover:bg-cloud hover:text-ink",
          open ? "bg-cloud text-ink" : "text-ink-soft",
        )}
      >
        <span className="text-ink-mute">{t.welcome.in}</span>
        {current ? <IconFolder width={15} height={15} /> : <IconHome width={15} height={15} />}
        {current?.name ?? t.welcome.noProject}
        <IconChevron width={15} height={15} className={cx("transition-transform", open && "rotate-180")} />
      </button>

      {real.length === 0 && (
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            setOpen(true);
          }}
          aria-haspopup="dialog"
          aria-expanded={open && adding}
          className="yume-press flex h-[34px] items-center gap-1.5 rounded-full bg-sky pr-3.5 pl-3 text-sm font-medium whitespace-nowrap text-white shadow-[var(--shadow-ink-sm)] transition-transform hover:-translate-y-px"
        >
          <IconPlus width={15} height={15} />
          {t.welcome.addProject}
        </button>
      )}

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
                onCancel={() => {
                  setAdding(false);
                  requestAnimationFrame(() => addRow.current?.focus());
                }}
              />
            </div>
          ) : (
            <Choice ref={addRow} icon={<IconPlus width={16} height={16} />} label={t.sidebar.addProject} checked={false} onClick={() => setAdding(true)} />
          )}
        </div>
      </Popover>
    </>
  );
}

function Choice({
  ref,
  icon,
  label,
  hint,
  title,
  checked,
  onClick,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  icon: React.ReactNode;
  label: string;
  hint?: string;
  title?: string;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={checked}
      onClick={onClick}
      title={title}
      className="flex w-full items-center gap-2.5 rounded-item yume-item px-2.5 py-2 text-left text-ink hover:bg-cloud-line focus-visible:bg-cloud-line"
    >
      <span className="shrink-0 text-ink-mute">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {hint && <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-mute">{hint}</span>}
      {checked && <IconCheck width={15} height={15} className="shrink-0 text-sky-ink" />}
    </button>
  );
}
