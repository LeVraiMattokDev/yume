import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { activityFilters, type ActivityFilter, type ProjectHeading } from "../lib/sidebar.ts";
import { openProjectPicker, selectProject, useApp } from "../state/store.ts";
import { openMenuFrom } from "./ContextMenu.tsx";
import { IconCheck, IconChevron, IconClose, IconFilter, IconFolder, IconPlus } from "./icons.tsx";
import { RowButton } from "./SidebarRow.tsx";
import { Tooltip } from "./Tooltip.tsx";

export function SidebarControls({ grouped, onGroup, filter, onFilter }: {
  grouped: boolean;
  onGroup: () => void;
  filter: ActivityFilter;
  onFilter: (filter: ActivityFilter) => void;
}) {
  const t = useT();
  const labels = { all: t.sidebar.allThreads, working: t.thread.workingStatus, attention: t.sidebar.attention, unread: t.sidebar.unread };
  const button = "yume-item grid size-7 shrink-0 place-items-center rounded-icon text-white/85 hover:bg-white/12 hover:text-white data-[menu-open]:bg-white/15 phone:size-9";

  return (
    <div className="mt-2 flex items-center gap-0.5 px-3 phone:mt-1">
      {filter === "all" ? (
        <h2 className="min-w-0 flex-1 truncate px-2 text-xs font-semibold tracking-wide text-white/85">{grouped ? t.palette.projects : t.sidebar.nav}</h2>
      ) : (
        <button
          type="button"
          className="yume-item mr-auto flex min-w-0 items-center gap-1 rounded-chip bg-white/15 px-2 py-1 text-xs font-medium text-white hover:bg-white/20 phone:py-2"
          aria-label={`${labels[filter]}, ${t.sidebar.clearFilter}`}
          onClick={() => onFilter("all")}
        >
          <span className="truncate">{labels[filter]}</span>
          <IconClose width={13} height={13} className="shrink-0" />
        </button>
      )}
      {grouped && (
        <RowButton label={t.sidebar.addProject} onClick={() => openProjectPicker("add")}>
          <IconPlus width={16} height={16} />
        </RowButton>
      )}
      <Tooltip label={t.sidebar.groupByProject}>
        <button type="button" data-group-projects className={cx(button, grouped && "bg-white/16")} aria-label={t.sidebar.groupByProject} aria-pressed={grouped} onClick={onGroup}>
          <IconFolder width={16} height={16} />
        </button>
      </Tooltip>
      <Tooltip label={t.sidebar.threadFilter}>
        <button
          type="button"
          data-thread-filter={filter}
          className={cx(button, filter !== "all" && "bg-white/16")}
          aria-haspopup="menu"
          aria-label={t.sidebar.threadFilter}
          onClick={(event) => openMenuFrom(event.currentTarget, t.sidebar.threadFilter, activityFilters.map((id) => ({
            id,
            label: labels[id],
            icon: id === filter ? <IconCheck width={16} height={16} /> : null,
            onSelect: () => onFilter(id),
          })))}
        >
          <IconFilter width={17} height={17} />
        </button>
      </Tooltip>
    </div>
  );
}

export function ProjectRow({ row, active: isActive, onFold }: { row: ProjectHeading; active?: boolean; onFold?: () => void }) {
  const t = useT();
  const project = useApp((s) => s.projects.find((p) => p.id === row.projectId));
  const selected = useApp((s) => s.activeProjectId === row.projectId);
  const active = isActive ?? selected;
  const name = project?.scratch ? t.welcome.noProject : project?.name ?? row.projectId;
  const start = () => selectProject(row.projectId);
  const foldable = Boolean(onFold && row.count);
  return (
    <div data-project={row.projectId} className={cx("flex h-full items-center rounded-chip pr-1 text-white/90 hover:bg-white/8", active && row.folded && "bg-white/12")}>
      <button
        type="button"
        className="yume-item flex h-full min-w-0 flex-1 items-center gap-1 rounded-chip px-1 text-left text-xs font-semibold"
        aria-expanded={foldable ? !row.folded : undefined}
        onClick={foldable ? onFold : start}
        title={project?.scratch ? name : project?.path}
      >
        <IconChevron width={14} height={14} className={cx("shrink-0 transition-transform", row.folded && "-rotate-90", !foldable && "invisible")} />
        <IconFolder width={15} height={15} className="mr-0.5 shrink-0" />
        <span className="truncate">{name}</span>
        <span className="ml-1 text-2xs font-normal text-white/70">{row.count}</span>
      </button>
      <RowButton label={t.sidebar.newThreadIn(name)} onClick={start}>
        <IconPlus width={15} height={15} />
      </RowButton>
    </div>
  );
}
