import { memo, useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { stoppedReply } from "@yume/desktop/src/lib/streaming.ts";
import { NOTHING_NEW, type Message, type MessagePart } from "@yume/protocol";
import { workedLabel, workingLabel } from "@yume/desktop/src/lib/reply-time.ts";
import { watchReply } from "@yume/desktop/src/lib/stream-rate.ts";
import { onDaemonEvent } from "../state/store.ts";
import { locale, t } from "../i18n/index.ts";
import { bytesOf } from "../lib/format.ts";
import { sentPicture } from "../lib/sent-pictures.ts";
import { textOf, type ThreadRow } from "../lib/thread-rows.ts";
import { CopyButton } from "./Code.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import { Text, textStyle } from "./kit.tsx";
import { Markdown } from "./Markdown.tsx";
import { alpha, RADIUS } from "./palette.ts";
import { useColors } from "./theme.tsx";
import { Work } from "./Work.tsx";

type AttachmentPart = Extract<MessagePart, { kind: "attachment" }>;

function Sent({ threadId, file }: { threadId: string; file: AttachmentPart }) {
  const c = useColors();
  const image = file.mime.startsWith("image/");
  // undefined while it loads, null when there is nothing to show.
  const [uri, setUri] = useState<string | null | undefined>(image ? undefined : null);
  useEffect(() => {
    if (!image) return;
    let live = true;
    void sentPicture(threadId, file.path).then((url) => live && setUri(url));
    return () => {
      live = false;
    };
  }, [image, threadId, file.path]);

  // The same place before and after: nothing moves when it comes.
  if (uri !== null)
    return (
      <View style={{ width: 200, height: 150, borderRadius: RADIUS.control, overflow: "hidden", backgroundColor: c.cloudShade }}>
        {uri && <Image source={{ uri }} style={{ flex: 1 }} contentFit="cover" transition={150} accessibilityLabel={file.name} />}
      </View>
    );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%", borderRadius: RADIUS.chip, borderWidth: 1, borderColor: c.cloudShade, backgroundColor: c.cloudWarm, paddingHorizontal: 8, paddingVertical: 5 }}>
      <Icon name="file" size={15} color={c.inkMute} />
      <Text size="xs" numberOfLines={1} style={{ flexShrink: 1 }}>
        {file.name}
      </Text>
      <Text size="2xs" tone="inkMute">
        {bytesOf(file.size, t)}
      </Text>
    </View>
  );
}

function UserMessage({ message }: { message: Message }) {
  const c = useColors();
  const text = message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n");
  const files = message.parts.filter((p) => p.kind === "attachment");
  const origin = message.parts.find((p) => p.kind === "origin");
  if (origin) return <Note icon="refresh" text={t.baku.origin[origin.by](origin.name)} />;
  return (
    <View style={{ alignSelf: "flex-end", maxWidth: "86%", gap: 8, borderRadius: RADIUS.bubble, borderBottomRightRadius: RADIUS.icon, backgroundColor: c.cloudLine, paddingHorizontal: 15, paddingVertical: 10, marginTop: 10 }}>
      {text ? (
        <Text selectable style={textStyle("md")}>
          {text}
        </Text>
      ) : null}
      {files.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {files.map((file, i) => (
            <Sent key={i} threadId={message.threadId} file={file} />
          ))}
        </View>
      )}
    </View>
  );
}

/** A thin line between two messages: something happened that nobody said. */
function Note({ icon, text }: { icon?: IconName; text: string }) {
  const c = useColors();
  const rule = <View style={{ flex: 1, height: 1, backgroundColor: c.cloudLine }} />;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      {rule}
      {icon && <Icon name={icon} size={14} color={c.inkMute} />}
      <Text size="xs" tone="inkMute" style={{ flexShrink: 1, textAlign: "center" }}>
        {text}
      </Text>
      {rule}
    </View>
  );
}

function Artifact({ title, kind }: { title: string; kind: string }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: RADIUS.control, borderWidth: 1, borderColor: c.cloudShade, backgroundColor: c.cloudWarm }}>
      <View style={{ width: 36, height: 36, borderRadius: RADIUS.chip, alignItems: "center", justifyContent: "center", backgroundColor: alpha(c.sky, 0.14) }}>
        <Icon name="sparkle" color={c.skyInk} />
      </View>
      <View style={{ flex: 1 }}>
        <Text size="sm" font="medium" numberOfLines={1}>
          {title}
        </Text>
        <Text size="xs" tone="inkMute">
          {`${kind} · ${t.mobile.onComputer}`}
        </Text>
      </View>
    </View>
  );
}

/** What a reply says, and why it stopped there. */
function Reply({ text, live, onFile }: { text: string; live: boolean; onFile: (href: string) => void }) {
  const stopped = stoppedReply(text);
  const said = stopped?.said ?? text;
  return (
    <>
      {said !== "" && <Markdown text={said} live={live} onFile={onFile} />}
      {stopped && (
        <Text size="sm" tone="inkMute">
          {t.message.endings[stopped.ending] ?? stopped.ending}
        </Text>
      )}
    </>
  );
}

const contextNote = (part: Extract<MessagePart, { kind: "context" }>) =>
  !part.shared ? t.message.contextOff : part.agents.length ? t.message.contextFrom(part.agents.join(", ")) : t.message.contextShared;

function PartView({ part, live, onFile }: { part: MessagePart; live: boolean; onFile: (href: string) => void }): ReactNode {
  switch (part.kind) {
    case "text":
      // A routine of a Baku with nothing to report.
      if (part.text.trim() === NOTHING_NEW) return <Note text={t.baku.nothingNew} />;
      return <Reply text={part.text} live={live} onFile={onFile} />;
    case "context":
      return <Note text={contextNote(part)} />;
    case "compaction":
      return <Note text={part.status === "running" ? t.context.running : part.status === "done" ? t.context.done : t.context.failed} />;
    case "artifact":
      return <Artifact title={part.title} kind={t.artifacts.kinds[part.artifactKind]} />;
    case "tool":
      // An artifact being made.
      return <Note icon="sparkle" text={t.artifacts.making} />;
    default:
      // An open question is asked over the composer.
      return null;
  }
}

function ReplyProgress({ message, provider }: { message: Message; provider: string }) {
  const [label, setLabel] = useState(() => workingLabel(provider, Date.now() - message.createdAt, null, t, locale));
  useEffect(() => watchReply(message.id, onDaemonEvent, (rate) => {
    setLabel(workingLabel(provider, Date.now() - message.createdAt, rate, t, locale));
  }), [message.id, message.createdAt, provider, t]);
  return <Text size="xs" tone="inkMute">{label}</Text>;
}

/** One line of the conversation. */
export const MessageRow = memo(function MessageRow({ provider, row, latest, cwd, onFile }: { provider: string; row: ThreadRow; /** The end of the conversation. */ latest: boolean; cwd: string; onFile: (href: string) => void }) {
  const { message, group, last } = row;
  if (message.role === "user") return <UserMessage message={message} />;
  if (!group)
    return (
      <Text size="sm" tone="inkMute">
        {t.message.noReply}
      </Text>
    );
  const live = message.state === "streaming" && last;
  const label = last && message.state === "complete" && message.role === "assistant" ? workedLabel(provider, message, t, locale) : null;
  const words = last && message.state !== "streaming" && message.role === "assistant" ? textOf(message) : "";
  return (
    <View style={{ gap: 10 }}>
      {group.kind === "work" ? <Work steps={group.steps} live={live && latest} cwd={cwd} /> : <PartView part={group.part} live={live} onFile={onFile} />}
      {live && latest && group.kind === "single" && group.part.kind === "text" && <ReplyProgress message={message} provider={provider} />}
      {(words !== "" || label) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 4 }}>
          {words !== "" && <CopyButton text={words} label={t.message.copyReply} />}
          {label && <Text size="xs" tone="inkMute" style={{ flexShrink: 1 }}>{label}</Text>}
        </View>
      )}
    </View>
  );
});
