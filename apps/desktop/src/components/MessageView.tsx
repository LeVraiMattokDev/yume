import { memo, useMemo, useState, type ComponentType, type SVGProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { StreamingMark, cx } from "@yume/ui";
import type { Message, MessagePart, ToolCategory } from "@yume/protocol";
import { formatBytes, relativeTo } from "../lib/paths.ts";
import { respondApproval } from "../state/store.ts";
import { DiffView, diffStats } from "./DiffView.tsx";
import {
  IconAlert,
  IconCheck,
  IconChevron,
  IconFile,
  IconGlobe,
  IconPencil,
  IconPlug,
  IconSearch,
  IconShield,
  IconSparkle,
  IconTerminal,
  IconTool,
} from "./icons.tsx";

const remarkPlugins = [remarkGfm];

type ToolPart = Extract<MessagePart, { kind: "tool" }>;
type AttachmentPart = Extract<MessagePart, { kind: "attachment" }>;
type ApprovalPart = Extract<MessagePart, { kind: "approval" }>;

/** Message utilisateur : un morceau de ciel posé sur le papier, pièces jointes comprises. */
function UserMessage({ message }: { message: Message }) {
  const text = message.parts.map((p) => (p.kind === "text" ? p.text : "")).join("\n");
  const files = message.parts.filter((p): p is AttachmentPart => p.kind === "attachment");
  return (
    <div className="yume-enter flex justify-end">
      <div className="max-w-[min(82%,620px)] rounded-[var(--radius-bubble)] rounded-br-md bg-sky px-4 py-2.5 text-white shadow-[var(--shadow-ink-sm)]">
        {text && <p className="whitespace-pre-wrap">{text}</p>}
        {files.length > 0 && (
          <ul className={cx("flex flex-wrap gap-1.5", text && "mt-2")}>
            {files.map((f, i) => (
              <li key={i} className="flex max-w-full items-center gap-1.5 rounded-[var(--radius-chip)] bg-white/14 px-2 py-1 text-xs" title={f.path}>
                <IconFile width={14} height={14} className="shrink-0 opacity-80" />
                <span className="truncate">{f.name}</span>
                <span className="shrink-0 text-white/65">{formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const Markdown = memo(function Markdown({ text, caret }: { text: string; caret: boolean }) {
  return (
    <div className={cx("yume-prose", caret && "yume-caret-last")}>
      <ReactMarkdown remarkPlugins={remarkPlugins}>{text}</ReactMarkdown>
    </div>
  );
});

const CATEGORY_ICON: Record<ToolCategory, ComponentType<SVGProps<SVGSVGElement>>> = {
  command: IconTerminal,
  read: IconFile,
  edit: IconPencil,
  search: IconSearch,
  web: IconGlobe,
  mcp: IconPlug,
  agent: IconSparkle,
  plan: IconCheck,
  other: IconTool,
};

function str(input: unknown, ...keys: string[]) {
  if (!input || typeof input !== "object") return undefined;
  for (const k of keys) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

/** Un appel d'outil : une ligne compacte, dépliable vers sa sortie, son diff ou ses paramètres. */
function ToolBlock({ part, cwd }: { part: ToolPart; cwd?: string }) {
  const category = part.category ?? "other";
  const Icon = CATEGORY_ICON[category];
  const [verb, ...rest] = part.title.split(" · ");
  const target = relativeTo(rest.join(" · "), cwd);
  const stats = useMemo(() => (part.diff ? diffStats(part.diff) : null), [part.diff]);
  const command = category === "command" ? str(part.input, "command", "CommandLine", "cmd") : undefined;
  const hasBody = Boolean(part.output || part.diff || (category === "mcp" && part.input));
  const [open, setOpen] = useState(false);

  const row = (
    <>
      <span
        className={cx(
          "grid size-6 shrink-0 place-items-center rounded-md",
          part.status === "error" ? "bg-ember/12 text-ember" : part.status === "running" ? "bg-glow/25 text-ink" : "bg-cloud-line text-ink-soft",
        )}
      >
        {part.status === "error" ? <IconAlert width={14} height={14} /> : <Icon width={14} height={14} />}
      </span>
      <span className="shrink-0 text-ink-soft">{verb}</span>
      {target && <span className="min-w-0 truncate font-mono text-[0.78rem] text-ink">{target}</span>}
      {stats && (stats.additions > 0 || stats.deletions > 0) && (
        <span className="shrink-0 font-mono text-2xs tabular-nums">
          <span className="text-leaf">+{stats.additions}</span> <span className="text-ember">−{stats.deletions}</span>
        </span>
      )}
      {part.status === "running" && <StreamingMark className="ml-1" label="Outil en cours" />}
      {hasBody && <IconChevron width={15} height={15} className={cx("ml-auto shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />}
    </>
  );

  if (!hasBody) return <div className="flex items-center gap-2.5 px-1 py-1 text-sm">{row}</div>;
  return (
    <div className={cx("rounded-[var(--radius-control)] transition-colors", open && "bg-cloud-line/45 pb-2")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-1 py-1 text-left text-sm hover:bg-cloud-line/60"
      >
        {row}
      </button>
      {open && (
        <div className="mt-1 space-y-2 px-2">
          {category === "command" && (
            <pre className="yume-scroll max-h-80 overflow-auto rounded-[var(--radius-chip)] bg-night px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-night-ink shadow-[var(--shadow-ink-sm)]">
              {command && (
                <span className="text-night-mute">
                  <span className="text-glow select-none">$ </span>
                  {command}
                  {part.output ? "\n" : ""}
                </span>
              )}
              {part.output}
            </pre>
          )}
          {part.diff && (
            <div className="overflow-hidden rounded-[var(--radius-chip)] bg-cloud-warm ring-1 ring-cloud-shade">
              <DiffView diff={part.diff} maxHeight={360} />
            </div>
          )}
          {category === "mcp" && part.input != null && (
            <pre className="yume-scroll max-h-48 overflow-auto rounded-[var(--radius-chip)] bg-cloud-warm px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-soft ring-1 ring-cloud-shade">
              {JSON.stringify(part.input, null, 2)}
            </pre>
          )}
          {category !== "command" && part.output && (
            <pre
              className={cx(
                "yume-scroll max-h-64 overflow-auto rounded-[var(--radius-chip)] px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap",
                part.status === "error" ? "bg-ember/8 text-ink" : "bg-cloud-warm text-ink-soft ring-1 ring-cloud-shade",
              )}
            >
              {part.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** Carte d'approbation : l'agent attend une réponse avant d'agir. */
function ApprovalCard({ part, threadId, cwd }: { part: ApprovalPart; threadId: string; cwd?: string }) {
  const [busy, setBusy] = useState(false);
  const command = str(part.input, "command", "CommandLine");
  const diff = str(part.input, "diff");
  const file = str(part.input, "file_path", "path", "notebook_path");
  const content = str(part.input, "content", "new_string");
  const pending = part.status === "pending";
  const decide = async (decision: "allow" | "deny") => {
    setBusy(true);
    try {
      await respondApproval(threadId, part.requestId, decision);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cx(
        "yume-enter overflow-hidden rounded-[var(--radius-control)] bg-cloud-warm ring-1",
        pending ? "shadow-[var(--shadow-ink)] ring-glow/70" : "ring-cloud-shade",
      )}
      role={pending ? "alertdialog" : undefined}
      aria-label={pending ? `Autoriser ${part.title}` : undefined}
    >
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
        <span className={cx("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", pending ? "bg-glow/30 text-ink" : "bg-cloud-line text-ink-soft")}>
          <IconShield width={16} height={16} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">{pending ? "L'agent demande ton accord" : "Demande d'accord"}</p>
          <p className="mt-0.5 truncate font-mono text-[0.78rem] text-ink-soft" title={part.title}>
            {relativeTo(part.title, cwd)}
          </p>
        </div>
        {!pending && (
          <span
            className={cx(
              "shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium",
              part.status === "allowed" ? "bg-leaf/12 text-leaf" : part.status === "denied" ? "bg-ember/10 text-ember" : "bg-cloud-line text-ink-mute",
            )}
          >
            {part.status === "allowed" ? "Autorisé" : part.status === "denied" ? "Refusé" : "Expiré"}
          </span>
        )}
      </div>
      {pending && (command || diff || content) && (
        <div className="px-4 pb-3">
          {command ? (
            <pre className="yume-scroll max-h-40 overflow-auto rounded-[var(--radius-chip)] bg-night px-3 py-2 font-mono text-xs whitespace-pre-wrap text-night-ink">
              <span className="text-glow select-none">$ </span>
              {command}
            </pre>
          ) : diff ? (
            <div className="overflow-hidden rounded-[var(--radius-chip)] ring-1 ring-cloud-shade">
              <DiffView diff={diff} maxHeight={240} />
            </div>
          ) : (
            <pre className="yume-scroll max-h-40 overflow-auto rounded-[var(--radius-chip)] bg-cloud-line/60 px-3 py-2 font-mono text-xs whitespace-pre-wrap text-ink-soft">
              {file && <span className="block text-ink-mute">{relativeTo(file, cwd)}</span>}
              {content}
            </pre>
          )}
        </div>
      )}
      {pending && (
        <div className="flex items-center justify-end gap-2 border-t border-cloud-line bg-cloud px-3 py-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void decide("deny")}
            className="rounded-[var(--radius-chip)] px-3.5 py-1.5 text-sm font-medium text-ink-soft hover:bg-cloud-line hover:text-ink disabled:opacity-60"
          >
            Refuser
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void decide("allow")}
            className="rounded-[var(--radius-chip)] bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px disabled:opacity-60"
          >
            Autoriser
          </button>
        </div>
      )}
    </div>
  );
}

type Group = { kind: "tools"; start: number; parts: ToolPart[] } | { kind: "single"; index: number; part: Exclude<MessagePart, ToolPart> };

/** Les appels d'outils consécutifs forment un seul bloc d'activité. */
function groupParts(parts: MessagePart[]): Group[] {
  const groups: Group[] = [];
  parts.forEach((part, index) => {
    const last = groups[groups.length - 1];
    if (part.kind === "tool") {
      if (last?.kind === "tools") last.parts.push(part);
      else groups.push({ kind: "tools", start: index, parts: [part] });
    } else groups.push({ kind: "single", index, part });
  });
  return groups;
}

function AssistantMessage({ message, providerLabel, cwd }: { message: Message; providerLabel: string; cwd?: string }) {
  const streaming = message.state === "streaming";
  const lastTextIndex = message.parts.map((p) => p.kind).lastIndexOf("text");
  const lastIsText = lastTextIndex === message.parts.length - 1;
  const waiting = message.parts.some((p) => p.kind === "approval" && p.status === "pending");

  return (
    <div className="yume-enter space-y-3">
      {groupParts(message.parts).map((group) => {
        if (group.kind === "tools")
          return (
            <div key={group.start} className="space-y-0.5 border-l-2 border-cloud-line pl-2.5">
              {group.parts.map((part) => (
                <ToolBlock key={part.toolId} part={part} cwd={cwd} />
              ))}
            </div>
          );
        const { part, index: i } = group;
        switch (part.kind) {
          case "text":
            return <Markdown key={i} text={part.text} caret={streaming && i === lastTextIndex && lastIsText} />;
          case "approval":
            return <ApprovalCard key={part.requestId} part={part} threadId={message.threadId} cwd={cwd} />;
          case "reasoning":
            return (
              <details key={i} className="group text-sm text-ink-mute">
                <summary className="flex cursor-pointer list-none items-center gap-1 hover:text-ink-soft [&::-webkit-details-marker]:hidden">
                  Réflexion
                  <IconChevron width={14} height={14} className="transition-transform group-open:rotate-180" />
                </summary>
                <p className="mt-1 border-l-2 border-cloud-shade pl-3 whitespace-pre-wrap">{part.text}</p>
              </details>
            );
          default:
            return null;
        }
      })}
      {streaming && !lastIsText && !waiting && (
        <div className="flex items-center gap-2.5 pt-1 text-sm text-ink-mute">
          <StreamingMark />
          {providerLabel} travaille
        </div>
      )}
      {message.state === "error" && message.parts.length === 0 && <p className="text-sm text-ink-mute">Aucune réponse.</p>}
    </div>
  );
}

export const MessageView = memo(function MessageView({ message, providerLabel, cwd }: { message: Message; providerLabel: string; cwd?: string }) {
  return message.role === "user" ? <UserMessage message={message} /> : <AssistantMessage message={message} providerLabel={providerLabel} cwd={cwd} />;
});
