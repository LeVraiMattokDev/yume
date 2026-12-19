import { useT } from "../i18n/index.ts";
import { useApp } from "../state/store.ts";
import { Composer } from "./Composer.tsx";
import { Moon } from "./Moon.tsx";
import { ProjectForm } from "./ProjectForm.tsx";

/** New thread home: lots of sky, the moon, and the floating composer. */
export function Welcome({ pickerOpen }: { pickerOpen?: boolean }) {
  const t = useT();
  const draft = useApp((s) => s.draft);
  const projects = useApp((s) => s.projects);
  const activeProjectId = useApp((s) => s.activeProjectId);
  const project = projects.find((p) => p.id === activeProjectId);

  return (
    <section className="flex h-full flex-col items-center justify-center px-6 pb-[8vh]">
      <Moon size={112} floating />
      {project ? (
        <>
          <h1 className="mt-6 text-center text-2xl font-light text-white">{t.welcome.prompt}</h1>
          <p className="mt-1.5 text-center text-sm text-white/70">{project.name}</p>
          <div className="mt-8 w-full max-w-[680px]">
            <Composer selection={draft} mode={draft.mode} workspace={draft.workspace} running={false} pickerOpen={pickerOpen} autoFocus />
          </div>
        </>
      ) : (
        <>
          <h1 className="mt-6 text-center text-2xl font-light text-white">{t.welcome.addProject}</h1>
          <div className="mt-7 w-full max-w-[420px] rounded-[var(--radius-bubble)] bg-cloud-warm p-4 shadow-[var(--shadow-ink)]">
            <ProjectForm />
          </div>
        </>
      )}
    </section>
  );
}
