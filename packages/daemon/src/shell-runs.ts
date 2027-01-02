import type { TurnUsage } from "@yume/protocol";
import { safeJson } from "./providers/cli-provider.ts";
import { cursorAuthRequired } from "./providers/cursor.ts";
import { readTokens } from "./providers/tokens.ts";

/** Cursor CLI requests observed in another provider's shell tools. Hidden script contents stay unknown. */
export interface ShellRun {
  model: string | null;
  usage?: TurnUsage;
}

type ExecutionEvidence = "always" | "success" | "result";

interface Candidate {
  model: string | null;
  evidence: ExecutionEvidence;
  loop: boolean;
}

interface Command {
  runs: Candidate[];
  mixed: boolean;
  ordered: boolean;
}

/** What may come before the command itself. */
const WRAPPERS = new Set(["command", "do", "else", "env", "exec", "if", "nice", "nohup", "setsid", "stdbuf", "sudo", "then", "time", "timeout", "until", "while", "!", "{"]);
const SHELLS = new Set(["bash", "cmd", "dash", "powershell", "pwsh", "sh", "zsh"]);
const QUESTIONS = new Set(["--help", "-h", "--list-models", "--version", "-v"]);
const CONTROL = new Set(["for", "select", "while", "until", "if", "case"]);
const END_CONTROL = new Set(["done", "fi", "esac"]);

function inspect(command: string): Command {
  const script = commandsOf(command);
  const runs: Candidate[] = [];
  let mixed = false;
  let ordered = script.ordered;
  const statusProvesChain = script.andOnly && !script.commands.some(({ words }) => words[0] === "false");
  const control: string[] = [];
  let stops = false;

  for (const { words, conditional } of script.commands) {
    const first = words[0]!;
    if (END_CONTROL.has(first)) control.pop();
    if (CONTROL.has(first)) control.push(first);

    const [name, ...args] = unwrap(words);
    if (!name || stops || END_CONTROL.has(first) || first === "for" || first === "select" || first === "case" || first === "}") continue;
    const program = name.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
    const evidence = control.length || (conditional && !statusProvesChain) ? "result" : conditional ? "success" : "always";
    const loop = control.some((kind) => kind === "for" || kind === "while" || kind === "until" || kind === "select");
    if (SHELLS.has(program)) {
      const at = args.findIndex((a) => /^(-[a-z]*c|-command|\/c)$/i.test(a));
      const rest = args.slice(at + 1);
      const inner = at < 0 ? null : inspect(["cmd", "powershell", "pwsh"].includes(program) ? rest.join(" ") : (rest[0] ?? ""));
      mixed ||= !inner || inner.mixed;
      if (inner) {
        ordered &&= inner.ordered;
        const forwardsStatus = statusProvesChain && first !== "!";
        for (const run of inner.runs) {
          const nested = run.evidence === "success" && !forwardsStatus ? "result" : run.evidence;
          const proof = evidence === "result" || nested === "result" ? "result" : evidence === "success" || nested === "success" ? "success" : "always";
          runs.push({ model: run.model, evidence: proof, loop: loop || run.loop });
        }
      }
    } else if (["cursor-agent", "agent"].includes(program) && args.some((a) => a === "--print" || /^-[fp]*p[fp]*$/.test(a)) && !args.some((a) => QUESTIONS.has(a))) {
      const at = args.findIndex((a) => a === "--model" || a.startsWith("--model="));
      const model = (args[at]?.startsWith("--model=") ? args[at].slice("--model=".length) : at >= 0 && args[at + 1]) || null;
      // The short name is shared by other executables. Require Cursor's result format for it.
      runs.push({ model, evidence: program === "agent" ? "result" : evidence, loop });
    } else {
      mixed ||= ![":", "true", "false", "wait"].includes(program);
      stops = evidence === "always" && ["exit", "return"].includes(program);
    }
  }
  return { runs, mixed, ordered };
}

/** Cursor uses camelCase token fields and can omit usage from a successful result. */
function cursorResult(obj: ReturnType<typeof safeJson>): { run: ShellRun; requestId?: string } | undefined {
  if (obj?.type !== "result" || typeof obj.session_id !== "string" || !obj.session_id || typeof obj.is_error !== "boolean") return;
  const requestId = typeof obj.request_id === "string" && obj.request_id ? obj.request_id : undefined;
  const identified = requestId && typeof obj.duration_ms === "number" && Number.isFinite(obj.duration_ms) && obj.duration_ms >= 0;
  const model = typeof obj.model === "string" ? obj.model : null;
  if (obj.usage == null) {
    if (identified && obj.subtype === "success" && obj.is_error === false) return { run: { model }, requestId };
    return;
  }
  const raw = obj.usage as Record<string, unknown>;
  if ((!identified && typeof obj.result !== "string") || typeof raw.inputTokens !== "number" || typeof raw.outputTokens !== "number") return;
  const usage = readTokens(raw);
  if (usage.inputTokens !== undefined && usage.outputTokens !== undefined) return { run: { model, usage }, requestId };
}

/** Startup failures and refused tool calls often arrive as plain diagnostics. */
function didNotRun(line: string): boolean {
  const message = line.replace(/\x1b\[[0-9;]*m/g, "").trim();
  return cursorAuthRequired(message)
    || /^(?:(?:the )?user (?:denied|doesn't want to proceed)\b|denied by (?:the )?user\b|(?:declined|rejected|skipped|denied)[.!]?$)/i.test(message)
    || /(?:^|:\s*)command not found:\s*['"]?(?:[^\s'"]*[\\/])?(?:cursor-agent|agent)(?:\.\w+)?['"]?$/i.test(message)
    || /\b(?:cursor-agent(?:\.\w+)?|agent(?:\.\w+)?)['": ]+.*(?:command not found|not found|not recognized|no such file|permission denied)/i.test(message);
}

/** Follows shell calls until a provider reports their result. An announcement alone is only intent. */
export class ShellRuns {
  private readonly open = new Map<string, Command>();
  private readonly settled = new Set<string>();

  constructor(private readonly report: (run: ShellRun, key: string) => void) {}

  start(toolId: string, input: unknown) {
    if (this.settled.has(toolId)) return;
    const data = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const text = typeof input === "string" ? input : [data.command, data.CommandLine, data.cmd].find((c) => typeof c === "string");
    if (typeof text !== "string") return; // A status update can omit the command.
    const command = /agent/i.test(text) ? inspect(text) : null;
    if (command?.runs.length) this.open.set(toolId, command);
    else this.open.delete(toolId);
  }

  end(toolId: string, output = "", failed = false) {
    const command = this.open.get(toolId);
    this.drop(toolId);
    if (!command) return;
    const { runs, mixed, ordered } = command;
    const repeats = runs.some((r) => r.loop);
    const limit = repeats ? Infinity : runs.length;
    const results: ShellRun[] = [];
    const requestIds = new Set<string>();
    let startupFailure = false;
    for (let at = 0; at < output.length;) {
      const newline = output.indexOf("\n", at);
      const end = newline === -1 ? output.length : newline;
      const line = output.slice(at, end).trimStart();
      if (line.startsWith("{")) {
        const json = safeJson(line);
        const authFailure = json?.is_error === true && typeof json.result === "string" && cursorAuthRequired(json.result);
        if (authFailure) startupFailure = true;
        else if (results.length < limit) {
          const result = cursorResult(json);
          if (result && (!result.requestId || !requestIds.has(result.requestId))) {
            if (result.requestId) requestIds.add(result.requestId);
            results.push(result.run);
          }
        }
      } else if (didNotRun(line)) startupFailure = true;
      at = end + 1;
    }

    // One result per static launch is positional only when the shell ran them in order.
    const positional = ordered && !repeats && !startupFailure && results.length === runs.length;
    const firstModel = runs[0]!.model;
    const sharedModel = runs.every((r) => r.model === firstModel) ? firstModel : null;
    const observed = results.map((r, i) => ({ ...r, model: r.model ?? (positional ? runs[i]!.model : sharedModel) }));
    if (!startupFailure && !(failed && (mixed || runs.length > 1))) {
      const certain = runs.filter((r) => r.evidence === "always" || (r.evidence === "success" && !failed));
      // A reported result might already represent a certain launch. Only add the shortfall.
      if (!observed.length) observed.push(...certain.map(({ model }) => ({ model })));
      else for (let i = observed.length; i < certain.length; i++) observed.push({ model: sharedModel });
    }
    observed.forEach((run, i) => this.report(run, `${toolId}:${i}`));
  }

  /** A refused or finished call cannot be started again by a later provider update. */
  drop(toolId: string) {
    this.open.delete(toolId);
    this.settled.add(toolId);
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
function commandsOf(command: string) {
  // The text given to `<<EOF` is no command.
  const text = command.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)?[ \t]*\2(?=\s|$)/g, "$3");
  const commands: { words: string[]; conditional: boolean }[] = [];
  let words: string[] = [];
  let conditional = false;
  let andOnly = true;
  let andNext = false;
  let ordered = true;
  const functionHeader = /(?:function[ \t]+[A-Za-z_][\w.-]*(?:[ \t]*\([ \t]*\))?|[A-Za-z_][\w.-]*[ \t]*\([ \t]*\))[ \t\r\n]*([({])/y;
  const functionBodies: string[] = [];
  const groups: boolean[] = [];
  let word: string | null = null;
  let quote = "";
  const flush = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const finish = () => {
    flush();
    if (words.length && !functionBodies.length) {
      if (commands.length && !andNext) andOnly = false;
      commands.push({ words, conditional: conditional || groups.includes(true) });
      andNext = false;
    }
    const hadWords = words.length > 0;
    words = [];
    return hadWords;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    const next = text[i + 1];
    if (!quote && word === null && !words.length) {
      functionHeader.lastIndex = i;
      const definition = /[A-Za-z_]/.test(c) ? functionHeader.exec(text) : null;
      if (definition) {
        // Definitions store commands for later. The shell has not executed the body.
        functionBodies.push(definition[1] === "{" ? "}" : ")");
        andOnly = false;
        i = functionHeader.lastIndex - 1;
        continue;
      }
    }
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && (next === '"' || next === "\\")) word += text[++i]!;
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if ((c === "\\" || c === "`") && next === "\n") i++;
    else if (c === "\\" && next && /['" #;&|(){}]/.test(next)) word = (word ?? "") + text[++i]!;
    else if (c === "#" && word === null) {
      while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    } else if (word === null && (!next || /[\s;|&)}]/.test(next)) && (
      (c === "{" && words.every((prefix) => WRAPPERS.has(prefix))) || (c === "}" && !words.length)
    )) {
      if (functionBodies.length) {
        if (c === "{") functionBodies.push("}");
        else if (functionBodies.at(-1) === "}") functionBodies.pop();
        if (!functionBodies.length) conditional = false;
      } else {
        andOnly = false;
        if (c === "{") groups.push(conditional);
        else groups.pop();
      }
    } else if (c === next && (c === "&" || c === "|")) {
      const hadWords = finish();
      if (!functionBodies.length) {
        andNext = c === "&" && hadWords;
        if (c === "|") andOnly = false;
      }
      conditional = true;
      i++;
    } else if (/[;|\n()]/.test(c) || (c === "&" && next !== ">" && text[i - 1] !== ">")) {
      const hadWords = finish();
      if (!functionBodies.length && (c === "(" || c === ")" || c === "|" || c === "&")) andOnly = false;
      if (!functionBodies.length && (c === "|" || (c === "&" && hadWords))) ordered = false;
      if (functionBodies.length) {
        if (c === "(") functionBodies.push(")");
        else if (c === ")" && functionBodies.at(-1) === ")") functionBodies.pop();
        if (!functionBodies.length) conditional = false;
      } else if (c === "(") groups.push(conditional);
      else if (c === ")") groups.pop();
      // A pipe or a newline immediately after a short-circuit operator stays in its right operand.
      if (c !== "|" && (c !== "\n" || hadWords)) conditional = false;
    } else if (/\s/.test(c)) flush();
    else word = (word ?? "") + c;
  }
  finish();
  return { commands, andOnly, ordered };
}
