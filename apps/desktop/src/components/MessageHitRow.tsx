import type { MessageHit } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { ContenderModel } from "./ContenderModel.tsx";
import { IconMessage } from "./icons.tsx";

/** A message found by the search: its thread, and one line of text around the match. */
export function MessageHitRow({ hit, title, project, archived }: { hit: MessageHit; title: string; project?: string; archived: boolean }) {
  const t = useT();
  return (
    <>
      <IconMessage width={16} height={16} className="mt-0.5 shrink-0 self-start text-ink-mute" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2.5">
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <ContenderModel threadId={hit.threadId} />
          {archived && <span className="shrink-0 rounded-full bg-cloud-line px-2 text-2xs text-ink-soft ring-1 ring-cloud-shade">{t.common.archived}</span>}
          {project && <span className="max-w-[40%] shrink-0 truncate text-xs text-ink-mute">{project}</span>}
        </span>
        <span className="block truncate text-xs text-ink-soft">
          {hit.before}
          <mark className="rounded-[3px] bg-glow/40 text-ink">{hit.match}</mark>
          {hit.after}
        </span>
      </span>
    </>
  );
}
