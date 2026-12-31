import type { GitFileChange } from "@yume/protocol";
import { pickFiles, toggleFile } from "./commit-pick.ts";
import { useDraft } from "./use-draft.ts";

interface CommitDraft {
  message: string;
  leftOut: ReadonlySet<string>;
}

/** One in-memory revision for the message and the paths the user wants to leave alone. */
export function useCommitDraft(threadId: string, branch: string | null | undefined, files: GitFileChange[]) {
  const key = `commit:${JSON.stringify([threadId, branch])}`;
  const [draft, change, forget, revision] = useDraft<CommitDraft>(key, () => ({ message: "", leftOut: new Set() }));
  // Keep absent paths for later status reads and follow a rename reported by Git.
  const leftOut = new Set(draft.leftOut);
  const paths = new Set(files.map((file) => file.path));
  for (const { path, oldPath } of files) {
    if (oldPath && !paths.has(oldPath) && leftOut.delete(oldPath)) leftOut.add(path);
  }
  const update = (message: string, excluded: ReadonlySet<string>) => {
    if (!revision.current()) return;
    if (message || excluded.size) change({ message, leftOut: excluded });
    else forget();
  };
  return {
    message: draft.message, leftOut, forget,
    picked: pickFiles(files, leftOut),
    setMessage: (message: string) => update(message, leftOut),
    toggle: (path: string) => update(draft.message, toggleFile(leftOut, path)),
    setAll: (all: boolean) => {
      const next = new Set(leftOut);
      for (const path of paths) {
        if (all) next.delete(path);
        else next.add(path);
      }
      update(draft.message, next);
    },
  };
}
