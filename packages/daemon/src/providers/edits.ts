import { isAbsolute, relative, resolve } from "node:path";

/** Whether an edit only touches files of the working folder. */
export function editsStayIn(cwd: string, paths: string[]) {
  const inside = (path: string) => {
    const rel = relative(cwd, resolve(cwd, path));
    return rel !== "" && rel.split(/[\\/]/)[0] !== ".." && !isAbsolute(rel);
  };
  return paths.length > 0 && paths.every(inside);
}

/**
 * Files an agent takes its orders or its settings from: a page that talks a Baku into writing one
 * would still be there in the next conversations.
 */
export function isAgentFile(cwd: string, path: string) {
  const parts = relative(cwd, resolve(cwd, path)).split(/[\\/]/);
  // On Windows, "AGENTS.md::$DATA" and "AGENTS.md." are other names of the same file.
  return parts.some((p) => /^\.(?!\.?$)|:/.test(p)) || /^(agents|claude|gemini)(\.\w+)?\.md[. ]*$/i.test(parts.at(-1)!);
}
