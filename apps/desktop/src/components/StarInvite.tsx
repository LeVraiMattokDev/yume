import { useState } from "react";
import { useT } from "../i18n/index.ts";
import { REPOSITORY, starProject } from "../lib/github-star.ts";
import { openExternalChecked } from "../lib/open-external.ts";
import { githubStar, neverAskForStar, rememberStarResponse, set, showNotice, useApp } from "../state/store.ts";

export function StarInvite({ blocked }: { blocked: boolean }) {
  const visible = useApp((s) => s.starInvite);
  const { starInvite: t, common } = useT();
  const [phase, setPhase] = useState<"idle" | "pending" | "browser" | "failed">("idle");
  if (!visible || blocked) return null;

  const pending = phase === "pending";
  const close = () => {
    if (!pending) set({ starInvite: false });
  };
  const thank = () => {
    neverAskForStar();
    showNotice(t.thanks);
  };
  const star = async () => {
    setPhase("pending");
    const result = await starProject(() => githubStar("star"), openExternalChecked);
    if (result === "success") thank();
    else {
      // Accepting the browser handoff is a positive answer, even when gh cannot verify it.
      if (result === "browser") rememberStarResponse();
      setPhase(result);
    }
  };

  return (
    <aside
      data-star-invite
      aria-label={t.title}
      aria-live="polite"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
      className="yume-enter fixed top-20 right-4 z-40 w-88 max-w-[calc(100%-1.5rem)] rounded-3xl bg-cloud p-4 text-sm text-ink shadow-[var(--shadow-ink-lg)] ring-1 ring-ink/10 phone:absolute phone:top-[calc(var(--safe-top)+3.5rem)] phone:right-3"
    >
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-glow/25 text-xl text-ink">★</span>
        <div className="grow">
          <h2 className="font-semibold">{t.title}</h2>
          <p role="status" className="text-xs text-ink-soft">{phase === "idle" ? t.hint : t[phase]}</p>
        </div>
        <button type="button" disabled={pending} aria-label={common.close} onClick={close} className="size-8 shrink-0 self-start rounded-full text-xl hover:bg-ink/5 disabled:opacity-50">×</button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {phase === "idle" || phase === "pending" ? (
          <button type="button" disabled={phase === "pending"} onClick={star} className="yume-press min-h-10 grow rounded-full bg-night px-3 font-medium text-night-ink disabled:opacity-60">
            {phase === "pending" ? t.pending : t.star}
          </button>
        ) : (
          <a href={REPOSITORY} target="_blank" rel="noreferrer" className="grow text-center underline">LeVraiMattokDev/yume</a>
        )}
        <button type="button" disabled={pending} onClick={close} className="min-h-10 rounded-full bg-ink/5 px-3 hover:bg-ink/10 disabled:opacity-50">{phase === "browser" ? common.close : t.later}</button>
      </div>
      {phase !== "pending" && (
        <div className="mt-2 flex flex-wrap justify-center gap-x-5 text-xs text-ink-soft">
          <button type="button" className="min-h-8 hover:underline" onClick={thank}>{t.already}</button>
          <button type="button" className="min-h-8 hover:underline" onClick={neverAskForStar}>{t.never}</button>
        </div>
      )}
    </aside>
  );
}
