import { useEffect, useState } from "react";
import { call, useApp } from "../state/store.ts";

/** Whether a project is a git repo, so that a thread can work on a copy of it. False until it is known. */
export function useIsRepo(projectId: string | null): boolean {
  const connected = useApp((s) => s.connection.state === "open");
  const [repo, setRepo] = useState<string | null>(null);
  useEffect(() => {
    if (!projectId || !connected) return;
    let live = true;
    call("projects.git", { projectId }).then(
      ({ isRepo }) => live && setRepo(isRepo ? projectId : null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [projectId, connected]);
  return projectId !== null && repo === projectId;
}
