import { readFileSync, statSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { OMIT_HEADERS, formatPatch, structuredPatch } from "diff";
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

export function toolFile(i: Input) {
  return str(i, "file_path", "filePath", "image_path", "path", "Path", "absolute_path", "notebook_path", "TargetFile", "target_file", "AbsolutePath");
}

/** Same, for what may be empty: an edit that only takes text away. */
const text = (i: Input, ...keys: string[]) => keys.map((k) => i[k]).find((v) => typeof v === "string");

export const short = (s: string | undefined, n = 80) => (s && s.length > n ? s.slice(0, n - 1) + "…" : (s ?? ""));

/** Shortens a path from the start so the file name stays visible. */
export const shortPath = (s: string | undefined, n = 200) => (s && s.length > n ? "…" + s.slice(s.length - n + 1) : (s ?? ""));

/** A path as the thread shows it: from the working folder when it is in there, else as the agent wrote it. */
export function pathFrom(cwd: string, path: string): string {
  if (!isAbsolute(path)) return path;
  const inner = relative(cwd, path);
  return inner && inner.split(/[\\/]/)[0] !== ".." && !isAbsolute(inner) ? inner.replaceAll("\\", "/") : path;
}

/** Unified diff between two versions of a text, found at `line` of its file. */
export function unifiedDiff(path: string, before: string, after: string, line = 1): string {
  const patch = structuredPatch("", "", before, after, "", "", { context: 3 });
  for (const hunk of patch.hunks) {
    hunk.oldStart += line - 1;
    hunk.newStart += line - 1;
  }
  // The library would write a Windows path, or an accent, between quotes and escaped.
  const name = path.replaceAll("\\", "/");
  return `--- a/${name}\n+++ b/${name}\n${formatPatch(patch, OMIT_HEADERS)}`;
}

/** Past this size, a file is not read to number the lines of an edit. */
const MAX_NUMBERED = 2 * 1024 * 1024;

/** Line of a file where an edit takes place, before or after it is made: the agents only give the text they replace. 1 when it cannot be told. */
function lineOf(file: string, before: string, after: string): number {
  try {
    const stat = isAbsolute(file) ? statSync(file) : null;
    if (!stat?.isFile() || stat.size > MAX_NUMBERED) return 1;
    const [content, ...parts] = [readFileSync(file, "utf8"), before, after].map((s) => s.replaceAll("\r\n", "\n"));
    const at = parts.map((part) => (part ? content!.indexOf(part) : -1)).find((i) => i >= 0) ?? 0;
    return content!.slice(0, at).split("\n").length;
  } catch {
    return 1;
  }
}

/** Diff of an edit made in `file`, from the text it replaces. */
export function editDiff(path: string, before: string, after: string, file = path): string {
  // A piece of a file rarely ends with its line: that says nothing of the end of the file.
  const end = before.endsWith("\n") || after.endsWith("\n") ? "" : "\n";
  const diff = unifiedDiff(path, before && before + end, after && after + end, lineOf(file, before, after));
  return diff.replace(/^\\ No newline.*\n/gm, "");
}

/**
 * Normalizes the tools of the various CLIs (Claude Code, Codex, Gemini, Cursor, Antigravity)
 * into a readable "Verb · target" title and a display category.
 */
export function classifyTool(rawName: string, rawInput: unknown): ToolDescription {
  const name = rawName.replace(/ToolCall$/, "");
  const i = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Input;
  const file = toolFile(i);
  const cmd = str(i, "command", "CommandLine", "cmd");
  const pattern = str(i, "pattern", "Query", "query", "glob", "SearchPath");
  const key = name.toLowerCase();

  if (key.startsWith("mcp__") || key === "mcp" || key.startsWith("mcp_")) {
    const parts = name.split(/__/).filter(Boolean);
    return { title: `MCP · ${parts.slice(1).join(" · ") || str(i, "toolName", "tool") || name}`, category: "mcp" };
  }

  switch (key) {
    case "image_view":
    case "view_image":
    case "read_image":
    case "viewimage":
    case "readimage":
    case "read":
    case "read_file":
    case "read_many_files":
    case "view_file":
    case "readfile":
      return { title: `Read · ${shortPath(file) || "file"}`, category: "read" };
    case "ls":
    case "list_dir":
    case "list_directory":
      return { title: `List · ${shortPath(file ?? str(i, "DirectoryPath", "dir_path")) || "."}`, category: "read" };
    case "write":
    case "write_file":
    case "write_to_file":
    case "create_file": {
      const content = text(i, "content", "CodeContent", "fileText", "contents");
      return {
        title: `Write · ${shortPath(file) || "file"}`,
        category: "edit",
        diff: file && content !== undefined ? unifiedDiff(file, "", content) : undefined,
      };
    }
    case "edit":
    case "multiedit":
    case "notebookedit":
    case "replace":
    case "replace_file_content":
    case "multi_replace_file_content":
    case "str_replace":
    case "search_replace":
    case "delete":
    case "delete_file": {
      const before = text(i, "old_string", "TargetContent", "old_str");
      const after = text(i, "new_string", "ReplacementContent", "new_str");
      const verb = key.startsWith("delete") ? "Delete" : "Edit";
      const title = `${verb} · ${shortPath(file) || "file"}`;
      if (!file || before === undefined || after === undefined) return { title, category: "edit" };
      return { title, category: "edit", diff: editDiff(file, before, after) };
    }
    case "bash":
    case "powershell":
    case "shell":
    case "run_shell_command":
    case "run_command":
    case "local_shell":
      return { title: `Run · ${short(cmd) || "shell"}`, category: "command" };
    case "grep":
    case "glob":
    case "search_file_content":
    case "grep_search":
    case "find_by_name":
    case "codebase_search":
    case "semsearch":
      return { title: `Search · ${short(pattern) || "project"}`, category: "search" };
    case "webfetch":
    case "web_fetch":
    case "read_url_content":
      return { title: `Fetch · ${short(str(i, "url", "Url", "prompt"))}`, category: "web" };
    case "websearch":
    case "web_search":
    case "google_web_search":
    case "search_web":
      return { title: `Web search · ${short(str(i, "query", "Query"))}`, category: "web" };
    case "todowrite":
    case "todo_list":
    case "update_plan":
    case "write_todos":
    case "taskcreate":
    case "taskupdate":
      return { title: "Plan", category: "plan" };
    case "tasklist":
    case "taskget":
      return { title: "Plan", category: "read" };
    case "task":
    case "agent":
      return { title: `Subagent · ${short(str(i, "description", "prompt"))}`, category: "agent" };
    case "toolsearch":
      return { title: "Find tools", category: "other" };
    case "skill":
      return { title: `Skill · ${short(str(i, "skill", "name"))}`, category: "other" };
    default:
      if (key.startsWith("browser_")) return { title: `Browser · ${name.slice(8).replace(/_/g, " ")}`, category: "web" };
      return { title: name, category: "other" };
  }
}
