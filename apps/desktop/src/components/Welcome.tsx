import { useApp } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { Moon } from "./Moon.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

/** Accueil d'un nouveau thread : beaucoup de ciel, la lune, et la zone de saisie qui flotte. */
export function Welcome({ pickerOpen }: { pickerOpen?: boolean }) {
  const draft = useApp((s) => s.draft);
  const projects = useApp((s) => s.projects);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const project = projects.find((p) => p.id === activeProjectId);

  return (
    <section className="flex h-full flex-col items-center justify-center px-6 pb-[8vh]">
      <Moon size={112} floating />
      {project ? (
        <>
          <h1 className="mt-6 text-center text-2xl font-light text-white">Qu'est-ce qu'on construit ?</h1>
          <p className="mt-1.5 text-center text-sm text-white/70">
            Nouveau thread dans <span className="font-medium text-white">{project.name}</span>
            {draft.workspace === "worktree" && <span className="text-white/70">, sur une branche isolée</span>}
          </p>
          <div className="mt-8 w-full max-w-[680px]">
            <Composer selection={draft} mode={draft.mode} workspace={draft.workspace} running={false} pickerOpen={pickerOpen} autoFocus />
          </div>
        </>
      ) : (
        <>
          <h1 className="mt-6 text-center text-2xl font-light text-white">Choisis un dossier de travail</h1>
          <p className="mt-1.5 max-w-sm text-center text-sm text-white/70">Les agents travailleront dans ce dossier, sur la machine du daemon.</p>
          <div className="mt-7 w-full max-w-[420px] rounded-[var(--radius-bubble)] bg-cloud-warm p-4 shadow-[var(--shadow-ink)]">
            <ProjectForm />
          </div>
        </>
      )}
    </section>
  );
}
