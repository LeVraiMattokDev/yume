import type { TurnUsage } from "@yume/protocol";
import { safeJson } from "./providers/cli-provider.ts";
import { readTokens } from "./providers/tokens.ts";

/*
 * Cursor runs that an agent starts from its own shell (`cursor-agent -p "..."`). They are no turn of
 * Yume, so nothing else would count them: the command says that a run took place, and its output how
 * many tokens it used when it was asked for JSON. Runs hidden in a script the agent calls stay unknown.
 */

export interface ShellRun {
  model: string | null;
  /** Undefined when the output does not say. */
  usage?: TurnUsage;
}

/** What may come before the command itself. */
const WRAPPERS = new Set(["command", "do", "else", "env", "exec", "if", "nice", "nohup", "setsid", "stdbuf", "sudo", "then", "time", "timeout", "until", "while", "!", "{"]);
const SHELLS = new Set(["bash", "cmd", "dash", "powershell", "pwsh", "sh", "zsh"]);
/** Asks the CLI something and runs nothing. */
const QUESTIONS = new Set(["--help", "-h", "--list-models", "--version", "-v"]);

/** The Cursor runs of a shell command (sh, PowerShell or cmd), in order. */
export function cursorRuns(command: string): ShellRun[] {
  return commandsOf(command).flatMap((words): ShellRun[] => {
    const [name, ...args] = unwrap(words);
    const program = (name ?? "").split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
    if (SHELLS.has(program)) {
      const at = args.findIndex((a) => /^(-[a-z]*c|-command|\/c)$/i.test(a));
      if (at < 0) return [];
      const rest = args.slice(at + 1);
      return cursorRuns(["cmd", "powershell", "pwsh"].includes(program) ? rest.join(" ") : (rest[0] ?? ""));
    }
    // `-p` is the only mode of this CLI without a terminal.
    if (!["cursor-agent", "agent"].includes(program) || !args.some((a) => a === "--print" || /^-[fp]*p[fp]*$/.test(a)) || args.some((a) => QUESTIONS.has(a))) return [];
    const at = args.findIndex((a) => a === "--model" || a.startsWith("--model="));
    return [{ model: (args[at]?.startsWith("--model=") ? args[at].slice("--model=".length) : at >= 0 && args[at + 1]) || null }];
  });
}

/** The runs of a command once its output is known. A loop starts more runs than its text names. */
function finished(runs: ShellRun[], output: string): ShellRun[] {
  const lines = output.split("\n").flatMap((line) => (line.trimStart().startsWith("{") ? [safeJson(line)] : []));
  const results = lines.filter((l) => l?.type === "result" && l.usage);
  return Array.from({ length: Math.max(runs.length, results.length) }, (_, i) => ({
    model: runs[i]?.model ?? runs.at(-1)!.model,
    ...(results[i] ? { usage: readTokens(results[i].usage) } : {}),
  }));
}

/** Follows the commands of one turn and reports each Cursor run once. */
export class ShellRuns {
  private readonly open = new Map<string, ShellRun[]>();

  /** `key` is the same for a run however often it is reported. */
  constructor(private readonly report: (run: ShellRun, key: string) => void) {}

  /** Agents announce a call again when they know more of it. */
  start(toolId: string, input: unknown) {
    const { command, CommandLine, cmd } = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const text = [command, CommandLine, cmd].find((c) => typeof c === "string");
    const runs = typeof text === "string" && text.includes("agent") ? cursorRuns(text) : [];
    if (runs.length) this.open.set(toolId, runs);
  }

  end(toolId: string, output = "", failed = false) {
    const runs = this.open.get(toolId);
    if (!runs) return;
    this.open.delete(toolId);
    if (failed && /agent\b.*(not found|not recognized)/i.test(output)) return;
    finished(runs, output).forEach((run, i) => this.report(run, `${toolId}:${i}`));
  }

  /** The user refused the command: it never ran. */
  drop(toolId: string) {
    this.open.delete(toolId);
  }

  /** The turn is over: what still runs was started all the same. */
  close() {
    for (const toolId of [...this.open.keys()]) this.end(toolId);
  }
}

/** Takes off what comes before the program: variables, `timeout 600`, `$out =`. */
function unwrap(words: string[]): string[] {
  let i = words[1] === "=" && words[0]?.startsWith("$") ? 2 : 0;
  for (let wrapped = false; i < words.length; i++) {
    const word = words[i]!;
    if (WRAPPERS.has(word)) wrapped = true;
    else if (!/^\w+=/.test(word) && !(wrapped && /^(-|\d+[smhd]?$)/.test(word))) break;
  }
  return words.slice(i);
}

/** The words of each simple command. Enough to recognize a program, no more: nothing is expanded. */
function commandsOf(command: string): string[][] {
  // The text given to `<<EOF` is no command.
  const text = command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)?[ \t]*\2(?=\s|$)/g, "$3");
  const commands: string[][] = [[]];
  let word: string | null = null;
  let quote = "";
  const flush = () => {
    if (word !== null) commands.at(-1)!.push(word);
    word = null;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && (next === '"' || next === "\\")) word += text[++i]!;
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if ((c === "\\" || c === "`") && next === "\n") i++;
    else if (c === "\\" && (next === "'" || next === '"' || next === " ")) word = (word ?? "") + text[++i]!;
    else if (/[;|\n()]/.test(c) || (c === "&" && next !== ">" && text[i - 1] !== ">")) {
      flush();
      commands.push([]);
    } else if (/\s/.test(c)) flush();
    else word = (word ?? "") + c;
  }
  flush();
  return commands.filter((words) => words.length);
}
