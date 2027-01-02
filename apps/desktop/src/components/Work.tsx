import { useMemo, type ComponentType, type ReactNode, type SVGProps } from "react";
import { cx } from "@yume/ui";
import type { ToolCategory } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { toolTitle } from "../lib/baku.ts";
import { diffPath, splitFiles } from "../lib/diff.ts";
import { relativeTo } from "../lib/paths.ts";
import { commandOf, inputText, mcpInputOf, purposeOf, summarize, workSentence, type ApprovalPart, type Step, type ToolPart } from "../lib/work.ts";
import { ToolImagePreview } from "./ToolImagePreview.tsx";
import { DiffView, diffStats } from "./DiffView.tsx";
import {
  IconAlert,
  IconChevron,
  IconFile,
  IconGlobe,
  IconPencil,
  IconPlan,
  IconPlug,
  IconSearch,
  IconShield,
  IconSparkle,
  IconTerminal,
  IconTool,
} from "./icons.tsx";

const CATEGORY_ICON: Record<ToolCategory, ComponentType<SVGProps<SVGSVGElement>>> = {
  command: IconTerminal,
  read: IconFile,
  edit: IconPencil,
  search: IconSearch,
  web: IconGlobe,
  mcp: IconPlug,
  agent: IconSparkle,
  plan: IconPlan,
  other: IconTool,
};

const PLAIN = "yume-scroll overflow-auto rounded-icon px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap";
const PAPER = cx(PLAIN, "bg-cloud-warm text-ink-soft ring-1 ring-cloud-shade");

/** A command and what it answered, on the night sky of the terminal. */
function Terminal({ command, output }: { command: string; output?: string }) {
  return (
    <pre className={cx(PLAIN, "max-h-80 bg-night text-night-ink")}>
      <span className={cx(output && "text-night-mute")}>
        <span className="text-glow select-none">$ </span>
        {command}
        {output ? "\n" : ""}
      </span>
      {output}
    </pre>
  );
}

/** Each file under its name when the call changes several. */
function Change({ diff }: { diff: string }) {
  const files = splitFiles(diff);
  return files.map((file, i) => (
    <div key={i} className="overflow-hidden rounded-icon bg-cloud-warm ring-1 ring-cloud-shade not-first:mt-2">
      {files.length > 1 && <p className="truncate px-3 py-1.5 font-mono text-xs text-ink-soft">{diffPath(file)}</p>}
      <DiffView diff={file} maxHeight={360} />
    </div>
  ));
}

/** What the agent asks to do: the whole command, the change or the text to write, from the question or from the call it is about. Null when its title says it all. */
export function askedDetails(part: ApprovalPart, cwd?: string, about?: ToolPart): ReactNode {
  const { input } = part;
  const asked = mcpInputOf(part);
  if (asked) return <pre className={cx(PAPER, "max-h-60")}>{asked}</pre>;
  const command = commandOf(input);
  if (command) return <Terminal command={command} />;
  const diff = inputText(input, "diff") ?? about?.diff;
  if (diff) return <Change diff={diff} />;
  const content = inputText(input, "content", "new_string");
  if (!content) return about ? toolDetails(about) : null;
  const file = inputText(input, "file_path", "path", "notebook_path");
  return (
    <pre className={cx(PAPER, "max-h-60")}>
      {file && <span className="block text-ink-mute">{relativeTo(file, cwd)}</span>}
      {content}
    </pre>
  );
}

/** The command of a call to the shell, whatever it was for. */
const shellCommand = ({ category, input }: ToolPart) => (category === "mcp" ? undefined : commandOf(input));

function toolDetails(tool: ToolPart, threadId?: string): ReactNode {
  const { category, input, output, diff, status } = tool;
  const command = shellCommand(tool);
  const asked = category === "mcp" && input != null;
  if (!command && !output && !diff && !asked && !(threadId && tool.images?.length)) return null;
  return (
    <>
      {threadId && tool.images?.length ? (
        <div className="flex flex-wrap gap-2">
          {tool.images.map((image, i) => (
            <ToolImagePreview key={`${threadId}:${i}:${image.kind}:${"path" in image ? image.path : ""}`} threadId={threadId} image={image} />
          ))}
        </div>
      ) : null}
      {command && <Terminal command={command} output={output} />}
      {diff && <Change diff={diff} />}
      {asked && <pre className={cx(PAPER, "max-h-48")}>{JSON.stringify(input, null, 2)}</pre>}
      {output && !command && <pre className={cx(status === "error" ? cx(PLAIN, "bg-ember/8 text-ink") : PAPER, "max-h-64")}>{output}</pre>}
    </>
  );
}

function Lines({ additions, deletions }: { additions: number; deletions: number }) {
  if (!additions && !deletions) return null;
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-2xs tabular-nums">
      {additions > 0 && <span className="text-leaf-ink">+{additions}</span>}
      {deletions > 0 && <span className="text-ember-ink">−{deletions}</span>}
    </span>
  );
}

function Alert({ count, label, className }: { count: number; label: (count: number) => string; className: string }) {
  if (!count) return null;
  return (
    <span className={cx("flex shrink-0 items-center gap-1", className)}>
      <IconAlert width={13} height={13} />
      {label(count)}
    </span>
  );
}

/** One quiet line of the conversation; with `children`, a click opens them under it. */
function Line({ label, open, onToggle, children }: { label: ReactNode; open: boolean; onToggle: () => void; children?: ReactNode }) {
  const line = "flex max-w-full items-center gap-2 py-0.5 text-left text-sm text-ink-mute";
  if (!children) return <div className={line}>{label}</div>;
  return (
    <div>
      <button type="button" onClick={onToggle} aria-expanded={open} className={cx(line, "rounded-icon transition-colors hover:text-ink", open && "text-ink-soft")}>
        {label}
        <IconChevron width={14} height={14} className={cx("-ml-0.5 shrink-0 transition-transform", !open && "-rotate-90")} />
      </button>
      {open && <div className="yume-unfold mt-1.5 mb-1 space-y-2">{children}</div>}
    </div>
  );
}

const hasImages = ({ part }: Step) => part.kind === "tool" && !!part.images?.length;
const hasFailed = ({ part }: Step) => part.kind === "tool" && part.status === "error";
const hasWarned = ({ part }: Step) => part.kind === "tool" && part.warning === true;

/** A call or an answered question: what it is, and what it is about. `icon`: in a list, where it tells the steps apart. */
function StepLabel({ step, cwd, icon = false }: { step: Step; cwd?: string; icon?: boolean }) {
  const t = useT();
  const { part, answer } = step;
  const tool = part.kind === "tool" ? part : null;
  const stats = useMemo(() => (tool?.diff ? diffStats(tool.diff) : null), [tool?.diff]);
  if (part.kind === "reasoning") return null;

  const [verb, ...rest] = part.title.split(" · ");
  const target = relativeTo(rest.join(" · "), cwd);
  const purpose = purposeOf(part);
  const failed = hasFailed(step);
  const warned = hasWarned(step);
  const Icon = failed || warned ? IconAlert : tool ? CATEGORY_ICON[tool.category ?? "other"] : IconShield;
  const refused = answer === "denied" || answer === "expired";
  return (
    <>
      {(icon || failed || warned) && <Icon width={15} height={15} className={cx("shrink-0", failed && "text-ember-ink")} />}
      {failed && !refused && <span className="sr-only">{t.message.stepsFailed(1)}</span>}
      {warned && <span className="sr-only">{t.message.stepsWarned(1)}</span>}
      {purpose ? (
        <span className="min-w-0 truncate" title={target}>
          {purpose}
        </span>
      ) : (
        <span className="shrink-0">{t.message.verbs[verb!] ?? verb}</span>
      )}
      {target && !purpose && <span className="min-w-0 truncate font-mono text-[0.8125rem] text-ink-soft">{target}</span>}
      {stats && <Lines {...stats} />}
      {answer && answer !== "pending" && <span className={cx("shrink-0 text-2xs", refused && "font-medium text-ember-ink")}>{t.message[answer]}</span>}
    </>
  );
}

function stepDetails({ part }: Step, threadId: string, cwd?: string): ReactNode {
  if (part.kind === "tool") return toolDetails(part, threadId);
  return part.kind === "approval" ? askedDetails(part, cwd) : null;
}

const stepKey = ({ part }: Step, index: number) => (part.kind === "tool" ? part.toolId : part.kind === "approval" ? part.requestId : `thought-${index}`);

/** What the reader opened or closed in a message: its blocks of work and their steps, wherever these move as the reply grows. */
export type Opened = Record<string, boolean>;

/**
 * What the agent did between two pieces of text, in one line: the step it is on while it works,
 * then a sentence that counts what it did. A click shows every step; a single call opens at once.
 */
export function Work({ threadId, steps, start, cwd, live, opened, onOpen }: { threadId: string; steps: Step[]; start: number; cwd?: string; live: boolean; opened: Opened; onOpen: (key: string, open: boolean) => void }) {
  const t = useT();
  const summary = useMemo(() => summarize(steps), [steps]);
  const keys = steps.map(stepKey);
  const [first] = steps;
  if (steps.length === 1 && first!.part.kind !== "reasoning") {
    const key = keys[0]!;
    const open = opened[key] ?? hasImages(first!);
    return (
      <Line open={open} onToggle={() => onOpen(key, !open)} label={<StepLabel step={first!} cwd={cwd} />}>
        {stepDetails(first!, threadId, cwd)}
      </Line>
    );
  }

  const block = `block-${start}`;
  // One of its steps was open when the others came: it stays in view.
  const open = opened[block] ?? keys.some((key, i) => opened[key] ?? hasImages(steps[i]!));
  const last = steps.at(-1)!.part;
  const calls = steps.filter(({ part }) => part.kind !== "reasoning");
  const now = live && (last.kind === "reasoning" ? t.message.thinking : relativeTo(toolTitle(last.title, t), cwd).replace(" · ", " "));
  // With thoughts around it, a single call still says more than "ran 1 command".
  const only = !live && calls.length === 1 ? calls[0] : undefined;
  return (
    <Line
      open={open}
      onToggle={() => onOpen(block, !open)}
      label={
        only ? (
          <StepLabel step={only} cwd={cwd} />
        ) : (
          <>
            <span key={now || "done"} className={cx("min-w-0 truncate", live && "yume-tool-in")}>
              {now || workSentence(steps, summary, t)}
            </span>
            {live && calls.length > 1 && <span className="shrink-0">{t.message.steps(calls.length)}</span>}
            {!live && <Lines additions={summary.additions} deletions={summary.deletions} />}
            <Alert count={summary.failed} label={t.message.stepsFailed} className="text-ember-ink" />
            <Alert count={summary.warned} label={t.message.stepsWarned} className="text-ink-soft" />
          </>
        )
      }
    >
      <div className="space-y-1 border-l border-cloud-shade pl-3.5">
        {steps.map((step, i) => {
          const key = keys[i]!;
          if (step.part.kind === "reasoning")
            return (
              <p key={key} className="text-sm whitespace-pre-wrap text-ink-mute [overflow-wrap:anywhere]">
                {step.part.text}
              </p>
            );
          if (step === only)
            return (
              <div key={key} className="space-y-2 py-1 empty:hidden">
                {stepDetails(step, threadId, cwd)}
              </div>
            );
          // These open by themselves: their output says what went wrong, or what to know.
          const shown = opened[key] ?? (hasFailed(step) || hasWarned(step) || hasImages(step));
          return (
            <Line key={key} open={shown} onToggle={() => onOpen(key, !shown)} label={<StepLabel step={step} cwd={cwd} icon />}>
              {stepDetails(step, threadId, cwd)}
            </Line>
          );
        })}
      </div>
    </Line>
  );
}
