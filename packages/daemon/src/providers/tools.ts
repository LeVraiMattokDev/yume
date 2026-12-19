import { createTwoFilesPatch } from "diff";
import type { ToolCategory } from "@yume/protocol";

export interface ToolDescription {
  title: string;
  category: ToolCategory;
  diff?: string;
}

type Input = Record<string, unknown>;

const str = (i: Input, ...keys: string[]) => {
  for (const k of keys) if (typeof i[k] === "string" && i[k]) return i[k] as string;
  return undefined;
};

export const short = (s: string | undefined, n = 80) => (s && s.length > n ? s.slice(0, n - 1) + "…" : (s ?? ""));

/** Raccourcit un chemin par le début pour garder le nom du fichier visible. */
export const shortPath = (s: string | undefined, n = 200) => (s && s.length > n ? "…" + s.slice(s.length - n + 1) : (s ?? ""));

/** Diff unifié entre deux versions d'un texte (édition de fichier). */
export function unifiedDiff(path: string, before: string, after: string): string {
  return createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, "", "", { context: 3 })
    .split("\n")
    .slice(2) // retire l'en-tête « Index / === » ajouté par la lib
    .join("\n");
}

/**
 * Normalise les outils des différents CLI (Claude Code, Codex, Gemini, Cursor, Antigravity)
 * vers un titre lisible « Verbe · cible » et une catégorie d'affichage.
 */
export function classifyTool(rawName: string, rawInput: unknown): ToolDescription {
  const name = rawName.replace(/ToolCall$/, "");
  const i = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Input;
  const file = str(i, "file_path", "path", "Path", "absolute_path", "notebook_path", "TargetFile", "target_file", "AbsolutePath");
  const cmd = str(i, "command", "CommandLine", "cmd");
  const pattern = str(i, "pattern", "Query", "query", "glob", "SearchPath");
  const key = name.toLowerCase();

  if (key.startsWith("mcp__") || key === "mcp" || key.startsWith("mcp_")) {
    const parts = name.split(/__/).filter(Boolean);
    return { title: `MCP · ${parts.slice(1).join(" · ") || str(i, "toolName", "tool") || name}`, category: "mcp" };
  }

  switch (key) {
    case "read":
    case "read_file":
    case "read_many_files":
    case "view_file":
    case "readfile":
      return { title: `Lecture · ${shortPath(file) || "fichier"}`, category: "read" };
    case "ls":
    case "list_dir":
    case "list_directory":
      return { title: `Dossier · ${shortPath(file ?? str(i, "DirectoryPath", "dir_path")) || "."}`, category: "read" };
    case "write":
    case "write_file":
    case "write_to_file":
    case "create_file": {
      const content = str(i, "content", "CodeContent", "fileText", "contents");
      return {
        title: `Écriture · ${shortPath(file) || "fichier"}`,
        category: "edit",
        diff: file && content !== undefined ? unifiedDiff(file, "", content) : undefined,
      };
    }
    case "edit":
    case "multiedit":
    case "replace":
    case "replace_file_content":
    case "multi_replace_file_content":
    case "str_replace":
    case "search_replace":
    case "delete":
    case "delete_file": {
      const before = str(i, "old_string", "TargetContent", "old_str");
      const after = str(i, "new_string", "ReplacementContent", "new_str");
      const verb = key.startsWith("delete") ? "Suppression" : "Modification";
      return {
        title: `${verb} · ${shortPath(file) || "fichier"}`,
        category: "edit",
        diff: file && before !== undefined && after !== undefined ? unifiedDiff(file, before, after) : undefined,
      };
    }
    case "bash":
    case "shell":
    case "run_shell_command":
    case "run_command":
    case "local_shell":
      return { title: `Commande · ${short(cmd) || "shell"}`, category: "command" };
    case "grep":
    case "glob":
    case "search_file_content":
    case "grep_search":
    case "find_by_name":
    case "codebase_search":
    case "semsearch":
      return { title: `Recherche · ${short(pattern) || "projet"}`, category: "search" };
    case "webfetch":
    case "web_fetch":
    case "read_url_content":
      return { title: `Web · ${short(str(i, "url", "Url", "prompt"))}`, category: "web" };
    case "websearch":
    case "web_search":
    case "google_web_search":
    case "search_web":
      return { title: `Recherche web · ${short(str(i, "query", "Query"))}`, category: "web" };
    case "todowrite":
    case "todo_list":
    case "update_plan":
    case "write_todos":
      return { title: "Plan de travail", category: "plan" };
    case "task":
    case "agent":
      return { title: `Sous-agent · ${short(str(i, "description", "prompt"))}`, category: "agent" };
    default:
      if (key.startsWith("browser_")) return { title: `Navigateur · ${name.slice(8).replace(/_/g, " ")}`, category: "web" };
      return { title: name, category: "other" };
  }
}
