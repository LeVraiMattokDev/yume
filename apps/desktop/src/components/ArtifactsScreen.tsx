import { useMemo, useState, type KeyboardEvent } from "react";
import { fold } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { relativeTime } from "../lib/format.ts";
import { isComposing } from "../lib/shortcuts.ts";
import { showArtifact, useArtifacts } from "../state/artifacts.ts";
import { openScreen, useApp } from "../state/store.ts";
import { ARTIFACT_ICON } from "./ArtifactCard.tsx";
import { IconArtifact, IconSearch } from "./icons.tsx";
import { Modal, SoftButton } from "./Modal.tsx";

/** What the agents made in every thread, latest change first. Each one opens beside its thread. */
export function ArtifactsScreen() {
  const t = useT();
  const artifacts = useArtifacts((d) => d.artifacts);
  const threads = useApp((s) => s.threads);
  const projects = useApp((s) => s.projects);
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const threadOf = new Map(threads.map((x) => [x.id, x]));
    const projectOf = new Map(projects.map((p) => [p.id, p.scratch ? t.welcome.noProject : p.name]));
    return (artifacts ?? []).flatMap((artifact) => {
      const thread = threadOf.get(artifact.threadId);
      return thread ? [{ artifact, thread, project: projectOf.get(thread.projectId) ?? "" }] : [];
    });
  }, [artifacts, threads, projects, t]);
  const wanted = fold(query.trim());
  const found = rows.filter(({ artifact, thread, project }) => fold(`${artifact.title}\n${thread.title}\n${project}`).includes(wanted));

  const open = ({ artifact, thread }: (typeof rows)[number]) => {
    openScreen(null);
    showArtifact(thread.id, artifact.id);
  };

  /** Up and Down go through the search and what it found, Enter opens the first one. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isComposing(e.nativeEvent)) return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("input, button")];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") stops[(at + 1) % stops.length]!.focus();
    else if (e.key === "ArrowUp") stops.at(at - 1)!.focus();
    else if (e.key === "Enter" && at === 0 && found[0]) open(found[0]);
    else return;
    e.preventDefault();
  };

  return (
    <Modal title={t.artifacts.title} onClose={() => openScreen(null)} steady>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-sky/10 text-sky-ink" aria-hidden>
            <IconArtifact width={18} height={18} />
          </span>
          <p className="text-sm font-medium text-ink">{t.artifacts.none}</p>
          <p className="max-w-xs text-xs text-ink-mute">{t.artifacts.noneHint}</p>
        </div>
      ) : (
        <div onKeyDown={onKeyDown}>
          <div className="sticky -top-6 z-10 -mx-3 -mt-6 bg-cloud px-3 pt-6 pb-3 phone:-top-4 phone:-mt-4 phone:pt-4">
            <label className="flex items-center gap-2.5 rounded-control bg-cloud-warm px-3 ring-1 ring-cloud-shade focus-within:ring-2 focus-within:ring-glow">
              <IconSearch width={17} height={17} className="shrink-0 text-ink-mute" />
              <input
                data-autofocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.artifacts.search}
                aria-label={t.artifacts.search}
                className="min-w-0 flex-1 bg-transparent py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus-visible:outline-none"
              />
            </label>
          </div>
          {found.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
              <p className="text-sm text-ink-mute">{t.artifacts.noMatch}</p>
              <SoftButton onClick={() => setQuery("")}>{t.artifacts.clearSearch}</SoftButton>
            </div>
          )}
          <ul className="-mx-3">
            {found.map((row) => {
              const { artifact, thread, project } = row;
              const Icon = ARTIFACT_ICON[artifact.kind];
              return (
                <li key={artifact.id}>
                  <button
                    type="button"
                    onClick={() => open(row)}
                    className="yume-item flex w-full scroll-mt-26 items-center gap-3 rounded-item px-3 py-2 text-left hover:bg-cloud-line/70"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-chip bg-cloud-line text-ink-soft" title={t.artifacts.kinds[artifact.kind]}>
                      <Icon width={17} height={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{artifact.title}</span>
                      <span className="block truncate text-xs text-ink-mute">{thread.title}</span>
                    </span>
                    <span className="max-w-[30%] shrink-0 text-right text-xs text-ink-mute">
                      <span className="block truncate">{project}</span>
                      <span className="block">{thread.archivedAt ? t.common.archived : relativeTime(artifact.updatedAt)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Modal>
  );
}
