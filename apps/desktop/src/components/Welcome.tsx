import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "@yume/ui";
import type { Project } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { kbd } from "../lib/kbd.ts";
import { displayPath } from "../lib/paths.ts";
import { usePhone } from "../lib/phone.ts";
import { preferences } from "../lib/preferences.ts";
import { useBakus } from "../state/bakus.ts";
import { sendToLineup, setLineup, startLineup } from "../state/compare.ts";
import {
  NO_PROJECT,
  attempt,
  checkProjectGit,
  closeProjectPicker,
  isNoProject,
  isOldDaemon,
  openProjectPicker,
  removeProject,
  renameProject,
  selectProject,
  setMode,
  setWorkspace,
  useApp,
  type Draft,
} from "../state/store.ts";
import { Perch } from "./baku/Perch.tsx";
import { openPalette } from "./CommandPalette.tsx";
import { CompareSetup } from "./CompareSetup.tsx";
import { Composer } from "./Composer.tsx";
import { menuPoint, openContextMenu, openMenuFrom, type MenuEntry } from "./ContextMenu.tsx";
import { IconBranch, IconCheck, IconChevron, IconCompare, IconFolder, IconFolderMinus, IconHome, IconMore, IconPencil, IconPlus, IconWrench } from "./icons.tsx";
import { ModeSelect } from "./ModeSelect.tsx";
import { listEntry, Popover } from "./Popover.tsx";
import { ProjectForm } from "./ProjectForm.tsx";
import { ProjectSetupDialog } from "./ProjectSetup.tsx";
import { Segmented } from "./Segmented.tsx";
import { RenameInput, useRename } from "./SidebarRow.tsx";

/**
 * New thread home: lots of sky, where the thread runs (the project, then its folder,
 * a worktree, or one worktree per agent to compare), and the floating composer for what to do.
 */
export function Welcome() {
  const t = useT();
  const [hidden, hide] = useState(() => preferences.getItem("yume.hideHints") === "1");
  const draft = useApp((s) => s.draft);
  const noProject = useApp((s) => isNoProject(s));
  const projectId = useApp((s) => s.activeProjectId);
  // false: a folder without git, where a worktree cannot be made; undefined: not known (yet).
  const isRepo = useApp((s) => (s.activeProjectId ? s.projectGit[s.activeProjectId] : undefined));
  const picked = useApp((s) => s.lineup);
  const lineup = noProject || isRepo === false ? null : picked;
  const phone = usePhone();
  const waiting = useApp((s) => s.connection.state === "open" && s.approvals.length > 0);
  const bakus = useBakus((d) => d.bakus);

  useEffect(() => {
    if (projectId && !noProject) void checkProjectGit(projectId);
  }, [projectId, noProject]);
  useEffect(() => {
    if (isRepo === false && draft.workspace === "worktree") setWorkspace("root");
  }, [isRepo, draft.workspace]);

  const workspace = (
    <div className="workspace">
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

    </div>
  );

  return (
    <section onContextMenu={(e) => {
      if (!(e.target instanceof Element) || (!e.target.closest(".home-hints") && (!hidden || e.target.closest("button,input,textarea,[contenteditable]")))) return;
      e.preventDefault();
      openContextMenu(menuPoint(e), t.shortcuts.title, [{
        id: "hints", label: hidden ? t.welcome.showHints : t.welcome.hideHints, icon: <IconCheck />,
        onSelect: () => {
          preferences.setItem("yume.hideHints", hidden ? "0" : "1");
          hide(!hidden);
        },
      }]);
    }} className={cx("clearing yume-scroll-sky flex h-full flex-col items-center overflow-y-auto px-6 phone:px-3", waiting && "phone:pb-14")}>
      {/* What comes and goes up there never moves the composer. */}
      <div className="flex w-full flex-[40] phone:flex-[47] flex-col items-center justify-end">
        <h1 className="text-center font-display text-3xl font-normal text-white">{t.welcome.prompt}</h1>
        {phone && workspace}
        {lineup && <CompareSetup lineup={lineup} />}
        <div className={cx("w-full max-w-[744px] phone:max-w-[680px]", lineup ? "mt-3" : "mt-6")}>
          <Perch resting />
        </div>
      </div>
      <div className="w-full max-w-[744px] flex-[60] phone:max-w-[680px] phone:flex-[53]">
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
        {!phone && workspace}
        {!hidden && (
          <div className="home-hints mt-3 hidden flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-white/75 sm:flex pointer-coarse:hidden">
            <button
              type="button"
              onClick={openPalette}
              className="yume-press inline-flex items-center gap-1.5 rounded-chip px-1.5 py-0.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
            >
              <kbd className="rounded-icon bg-white/15 px-1.5 py-0.5 font-sans text-2xs font-medium text-white/90">{kbd("Mod+K")}</kbd>
              <span>{t.sidebar.search}</span>
            </button>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded-icon bg-white/15 px-1.5 py-0.5 font-sans text-2xs font-medium text-white/90">/</kbd>
              <span>{t.welcome.hintCommands}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded-icon bg-white/15 px-1.5 py-0.5 font-sans text-2xs font-medium text-white/90">@</kbd>
              <span>{bakus?.length ? t.welcome.hintFilesBakus : t.welcome.hintFiles}</span>
            </span>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("yume:shortcuts"))}
              className="yume-press inline-flex items-center gap-1.5 rounded-chip px-1.5 py-0.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
            >
              <kbd className="rounded-icon bg-white/15 px-1.5 py-0.5 font-sans text-2xs font-medium text-white/90">?</kbd>
              <span>{t.welcome.hintShortcuts}</span>
            </button>
          </div>
        )}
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

/** Where the new thread runs: no project (the default folder) or one of the projects, which are renamed and removed here too. */
function TargetPicker() {
  const t = useT();
  const projects = useApp((s) => s.projects);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const noProject = useApp((s) => isNoProject(s));
  const scratchDir = useApp((s) => s.projects.find((p) => p.scratch)?.path ?? s.settings?.scratchDir ?? null);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const picker = useApp((s) => s.projectPicker);
  const open = picker !== null;
  const adding = picker === "add";
  const anchor = useRef<HTMLButtonElement>(null);
  const addRow = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [settingUp, setSettingUp] = useState<string | null>(null);
  const setUp = projects.find((p) => p.id === settingUp);
  const real = projects.filter((p) => !p.scratch);
  const current = noProject ? null : real.find((p) => p.id === activeProjectId);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onClick={() => (open ? closeProjectPicker() : openProjectPicker("list"))}
        aria-haspopup="dialog"
        aria-expanded={open && !adding}
        aria-label={t.welcome.targetOf(current?.name ?? t.welcome.noProject)}
        title={current?.path ?? scratchDir ?? undefined}
        className={cx(
          "yume-press flex h-[34px] max-w-[min(20rem,100%)] items-center gap-1.5 rounded-full bg-cloud/95 pr-3 pl-3.5 text-sm whitespace-nowrap shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-colors hover:bg-cloud hover:text-ink",
          open ? "bg-cloud text-ink" : "text-ink-soft",
        )}
      >
        <span className="text-ink-mute">{t.welcome.in}</span>
        {current ? <IconFolder width={15} height={15} className="shrink-0" /> : <IconHome width={15} height={15} className="shrink-0" />}
        <span className="truncate">{current?.name ?? t.welcome.noProject}</span>
        <IconChevron width={15} height={15} className={cx("shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {real.length === 0 && (
        <button
          type="button"
          onClick={() => openProjectPicker("add")}
          aria-haspopup="dialog"
          aria-expanded={open && adding}
          className="yume-press flex h-[34px] items-center gap-1.5 rounded-full bg-cloud pr-3.5 pl-3 text-sm font-medium whitespace-nowrap text-sky-ink shadow-[var(--shadow-ink-sm)] ring-1 ring-ink/5 transition-transform hover:-translate-y-px"
        >
          <IconPlus width={15} height={15} />
          {t.welcome.addProject}
        </button>
      )}

      <Popover anchor={anchor} open={open} onClose={closeProjectPicker} width={300} prefer="down" align="start" label={t.welcome.target}>
        <div className="yume-scroll min-h-0 overflow-y-auto p-1.5 text-sm">
          <div ref={list} role="listbox" aria-label={t.welcome.target}>
            <Choice
              icon={<IconHome width={16} height={16} />}
              label={t.welcome.noProject}
              hint={scratchDir ? displayPath(scratchDir, homeDir) : "~"}
              title={scratchDir ?? undefined}
              checked={noProject}
              onClick={() => selectProject(NO_PROJECT)}
            />
            {real.length > 0 && <div className="my-1 border-t border-cloud-line" />}
            {real.map((p) => (
              <ProjectChoice
                key={p.id}
                project={p}
                checked={p.id === current?.id}
                onChoose={() => selectProject(p.id)}
                onSetUp={() => {
                  closeProjectPicker();
                  setSettingUp(p.id);
                }}
                // The focus went away with its row: arrows and Tab start from it.
                onRemoved={() => listEntry(list.current)?.focus()}
              />
            ))}
            <div className="my-1 border-t border-cloud-line" />
            {!adding && (
              <Choice ref={addRow} icon={<IconPlus width={16} height={16} />} label={t.sidebar.addProject} checked={false} onClick={() => openProjectPicker("add")} />
            )}
          </div>
          {adding && (
            <div className="p-1.5">
              <ProjectForm
                onDone={closeProjectPicker}
                onCancel={() => {
                  openProjectPicker("list");
                  requestAnimationFrame(() => addRow.current?.focus());
                }}
              />
            </div>
          )}
        </div>
      </Popover>
      {setUp && createPortal(<ProjectSetupDialog project={setUp} onClose={() => setSettingUp(null)} />, document.body)}
    </>
  );
}

/** A project of the list. Right click, F2 or "more": what can be done to the project itself. */
function ProjectChoice({ project, checked, onChoose, onSetUp, onRemoved }: { project: Project; checked: boolean; onChoose: () => void; onSetUp: () => void; onRemoved: () => void }) {
  const t = useT();
  const rename = useRename((name) => attempt(renameProject(project.id, name)), project.name);
  const entries = (): MenuEntry[] => [
    { id: "rename", label: t.common.rename, icon: <IconPencil width={16} height={16} />, onSelect: rename.start },
    // An older daemon does not know about it.
    ...(project.setup === undefined ? [] : [{ id: "setup", label: t.setup.open, icon: <IconWrench width={16} height={16} />, onSelect: onSetUp }]),
    { id: "sep", separator: true },
    {
      id: "remove",
      label: t.sidebar.removeProject,
      icon: <IconFolderMinus width={16} height={16} />,
      danger: true,
      ask: { title: t.sidebar.removeProjectTitle(project.name), note: t.sidebar.removeProjectNote, action: t.sidebar.remove },
      onSelect: () => attempt(removeProject(project.id).then(onRemoved)),
    },
  ];
  if (rename.editing) return <RenameInput value={project.name} label={t.project.projectName} maxLength={120} onDone={rename.onDone} />;
  return (
    <div
      role="presentation"
      className="group relative"
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(menuPoint(e), t.sidebar.projectActions, entries(), e.currentTarget.querySelector("button"));
      }}
      onKeyDown={(e) => {
        if (e.key !== "F2") return;
        e.preventDefault();
        rename.start();
      }}
    >
      <Choice ref={rename.button} icon={<IconFolder width={16} height={16} />} label={project.name} title={project.path} checked={checked} onClick={onChoose} className="pr-10" />
      <button
        type="button"
        // The keyboard has the menu key and F2: one stop per project is enough.
        tabIndex={-1}
        aria-label={t.sidebar.actionsFor(project.name)}
        title={t.sidebar.projectActions}
        aria-haspopup="menu"
        onClick={(e) => openMenuFrom(e.currentTarget, t.sidebar.projectActions, entries())}
        className="yume-press absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-icon text-ink-mute opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 hover:bg-cloud-shade hover:text-ink data-[menu-open]:bg-cloud-shade data-[menu-open]:opacity-100 pointer-coarse:opacity-100"
      >
        <IconMore width={16} height={16} />
      </button>
    </div>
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
  className,
}: {
  ref?: React.Ref<HTMLButtonElement>;
  icon: React.ReactNode;
  label: string;
  hint?: string;
  title?: string;
  checked: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={checked}
      onClick={onClick}
      title={title}
      className={cx("flex w-full items-center gap-2.5 rounded-item yume-item px-2.5 py-2 text-left text-ink hover:bg-cloud-line focus-visible:bg-cloud-line", className)}
    >
      <span className="shrink-0 text-ink-mute">{icon}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {hint && <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-mute">{hint}</span>}
      {checked && <IconCheck width={15} height={15} className="shrink-0 text-sky-ink" />}
    </button>
  );
}
