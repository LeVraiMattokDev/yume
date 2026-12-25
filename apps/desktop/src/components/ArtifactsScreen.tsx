import { useMemo, useState } from "react";
import { fold } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { relativeTime } from "../lib/format.ts";
import { showArtifact, useArtifacts } from "../state/artifacts.ts";
import { openScreen, useApp } from "../state/store.ts";
import { ARTIFACT_ICON } from "./ArtifactCard.tsx";
import { IconSearch } from "./icons.tsx";
import { Modal } from "./Modal.tsx";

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

  return (
    <Modal title={t.artifacts.title} onClose={() => openScreen(null)} steady>
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-mute">{t.artifacts.none}</p>
      ) : (
        <>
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
          {found.length === 0 && <p className="py-8 text-center text-sm text-ink-mute">{t.artifacts.noMatch}</p>}
          <ul className="-mx-3 mt-3">
            {found.map(({ artifact, thread, project }) => {
              const Icon = ARTIFACT_ICON[artifact.kind];
              return (
                <li key={artifact.id}>
                  <button
                    type="button"
                    onClick={() => {
                      openScreen(null);
                      showArtifact(thread.id, artifact.id);
                    }}
                    className="yume-item flex w-full items-center gap-3 rounded-item px-3 py-2 text-left hover:bg-cloud-line/70"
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
        </>
      )}
    </Modal>
  );
}
