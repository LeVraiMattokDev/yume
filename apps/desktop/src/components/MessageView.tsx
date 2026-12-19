import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { StreamingMark, cx } from "@yume/ui";
import type { Message, MessagePart } from "@yume/protocol";
import { IconAlert, IconCheck, IconTool } from "./icons.tsx";

const remarkPlugins = [remarkGfm];

/** Message utilisateur : un morceau de ciel posé sur le papier. */
function UserMessage({ message }: { message: Message }) {
  const text = message.parts.map((p) => (p.kind === "text" ? p.text : "")).join("\n");
  return (
    <div className="yume-enter flex justify-end">
      <div className="max-w-[min(82%,620px)] rounded-[var(--radius-bubble)] rounded-br-md bg-sky px-4 py-2.5 whitespace-pre-wrap text-white shadow-[var(--shadow-ink-sm)]">
        {text}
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

function ToolRow({ part, cwd }: { part: Extract<MessagePart, { kind: "tool" }>; cwd?: string }) {
  // Les titres du daemon suivent « Verbe · cible » : le verbe en texte, la cible en chasse fixe,
  // relative au dossier du projet quand c'est possible.
  const [verb, ...rest] = part.title.split(" · ");
  let target = rest.join(" · ");
  if (cwd) {
    const root = cwd.replace(/[\\/]+$/, "");
    target = target.split(root + "/").join("").split(root + "\\").join("");
  }
  const body = (
    <>
      <span
        className={cx(
          "grid size-6 shrink-0 place-items-center rounded-md",
          part.status === "error" ? "bg-ember/12 text-ember" : part.status === "running" ? "bg-glow/25 text-ink" : "bg-cloud-line text-ink-soft",
        )}
      >
        {part.status === "error" ? <IconAlert width={14} height={14} /> : part.status === "done" ? <IconCheck width={14} height={14} /> : <IconTool width={14} height={14} />}
      </span>
      <span className="shrink-0 text-ink-soft">{verb}</span>
      {target && <span className="min-w-0 truncate font-mono text-[0.78rem] text-ink">{target}</span>}
      {part.status === "running" && <StreamingMark className="ml-1" label="Outil en cours" />}
    </>
  );

  if (!part.output) return <div className="flex items-center gap-2.5 py-1 text-sm">{body}</div>;
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-[var(--radius-chip)] py-1 text-sm hover:bg-cloud-line/60 [&::-webkit-details-marker]:hidden">
        {body}
      </summary>
      <pre className="yume-scroll mt-1 mb-2 ml-8 max-h-64 overflow-auto rounded-[var(--radius-chip)] bg-cloud-line/70 px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink-soft">
        {part.output}
      </pre>
    </details>
  );
}

type ToolPart = Extract<MessagePart, { kind: "tool" }>;
type Group = { kind: "tools"; start: number; parts: ToolPart[] } | { kind: "single"; index: number; part: Exclude<MessagePart, ToolPart> };

/** Les appels d'outils consécutifs forment un seul bloc compact. */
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

  return (
    <div className="yume-enter space-y-3">
      {groupParts(message.parts).map((group) => {
        if (group.kind === "tools")
          return (
            <div key={group.start} className="space-y-0.5">
              {group.parts.map((part) => (
                <ToolRow key={part.toolId} part={part} cwd={cwd} />
              ))}
            </div>
          );
        const { part, index: i } = group;
        if (part.kind === "text")
          return <Markdown key={i} text={part.text} caret={streaming && i === lastTextIndex && lastIsText} />;
        return (
          <details key={i} className="text-sm text-ink-mute">
            <summary className="cursor-pointer list-none hover:text-ink-soft [&::-webkit-details-marker]:hidden">Réflexion</summary>
            <p className="mt-1 border-l-2 border-cloud-shade pl-3 whitespace-pre-wrap">{part.text}</p>
          </details>
        );
      })}
      {streaming && !lastIsText && (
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
