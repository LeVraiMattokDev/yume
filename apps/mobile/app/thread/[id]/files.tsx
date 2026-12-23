import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, BackHandler, FlatList, ScrollView, Text as NativeText, View } from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FileEntry, FileListing, FilePreview } from "@yume/protocol";
import { t } from "../../../src/i18n/index.ts";
import { bytesOf } from "../../../src/lib/format.ts";
import { fileSpans, linesOf, type Span } from "../../../src/lib/highlight.ts";
import { call, errorText, useApp } from "../../../src/state/store.ts";
import { CopyButton, Spans } from "../../../src/ui/Code.tsx";
import { ConnectionBar } from "../../../src/ui/Connection.tsx";
import { Icon } from "../../../src/ui/Icon.tsx";
import { Empty, ErrorNote, Header, IconButton, Row, Text, textStyle, useGoBack } from "../../../src/ui/kit.tsx";
import { useColors } from "../../../src/ui/theme.tsx";

const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const nameOf = (path: string) => path.split("/").pop() ?? path;

/** The folder of the thread, one folder at a time. `file`: opened from a link of a reply. */
export default function Files() {
  const { id, file: first } = useLocalSearchParams<{ id: string; file?: string }>();
  const c = useColors();
  const goBack = useGoBack();
  const { bottom } = useSafeAreaInsets();
  const connected = useApp((s) => s.connection.state === "open");
  const cwd = useApp((s) => s.threads.find((x) => x.id === id)?.cwd ?? "");
  const [folder, setFolder] = useState(first ? parentOf(first) : "");
  const [file, setFile] = useState<string | null>(first ?? null);
  const [listing, setListing] = useState<FileListing | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    let live = true;
    setError(null);
    call("files.list", { threadId: id, path: folder }).then(
      (l) => live && setListing(l),
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [id, folder]);
  useEffect(() => (connected ? load() : undefined), [connected, load]);

  const atTop = file !== null ? file === first : folder === "";
  const up = useCallback(() => {
    if (file !== null) setFile(null);
    else setFolder(parentOf(folder));
  }, [file, folder]);
  // The back button of Android goes up in the folders first.
  useEffect(() => {
    if (atTop) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      up();
      return true;
    });
    return () => back.remove();
  }, [atTop, up]);

  const root = cwd.split(/[\\/]/).filter(Boolean).pop() ?? t.tools.files;
  const at = file ?? folder;
  return (
    <View style={{ flex: 1 }}>
      <Header title={at ? nameOf(at) : root} hint={at ? parentOf(at) || root : null} onBack={atTop ? goBack : up} right={<IconButton icon="close" label={t.common.close} onPress={goBack} />} />
      <ConnectionBar />
      {file !== null ? (
        <Preview threadId={id} path={file} />
      ) : error ? (
        <View style={{ padding: 16 }}>
          <ErrorNote text={error} onRetry={load} />
        </View>
      ) : listing?.path !== folder ? (
        <ActivityIndicator color={c.inkMute} style={{ marginTop: 48 }} />
      ) : (
        <FlatList
          data={listing.entries}
          keyExtractor={(e) => e.path}
          contentContainerStyle={{ paddingBottom: bottom + 16 }}
          ListEmptyComponent={<Empty icon="folder" title={t.files.empty} />}
          ListFooterComponent={
            listing.truncated ? (
              <Text size="xs" tone="inkMute" style={{ padding: 16 }}>
                {t.files.more}
              </Text>
            ) : undefined
          }
          renderItem={({ item }) => <Entry entry={item} onOpen={() => (item.kind === "dir" ? setFolder(item.path) : setFile(item.path))} />}
        />
      )}
    </View>
  );
}

function Entry({ entry, onOpen }: { entry: FileEntry; onOpen: () => void }) {
  const c = useColors();
  const dir = entry.kind === "dir";
  const opens = dir || entry.kind === "file";
  const hint = entry.kind === "outside" || entry.kind === "loop" || entry.kind === "special" ? t.files[entry.kind] : undefined;
  return (
    <Row
      icon={dir ? "folder" : "file"}
      title={entry.name}
      hint={hint}
      disabled={!opens}
      onPress={onOpen}
      right={
        dir ? (
          <Icon name="right" size={16} color={c.inkMute} />
        ) : entry.size !== undefined ? (
          <Text size="xs" tone="inkMute">
            {bytesOf(entry.size, t)}
          </Text>
        ) : undefined
      }
    />
  );
}

const CodeLine = memo(function CodeLine({ spans, number, digits }: { spans: Span[]; number: number; digits: number }) {
  const c = useColors();
  const style = textStyle("2xs", "mono");
  return (
    <View style={{ flexDirection: "row" }}>
      <NativeText maxFontSizeMultiplier={1.4} style={[style, { width: digits * 7.4 + 22, textAlign: "right", paddingRight: 12, color: c.inkMute }]}>
        {number}
      </NativeText>
      <NativeText maxFontSizeMultiplier={1.4} selectable style={[style, { flex: 1, color: c.ink }]}>
        <Spans spans={spans} c={c} />
      </NativeText>
    </View>
  );
});

function Preview({ threadId, path }: { threadId: string; path: string }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const connected = useApp((s) => s.connection.state === "open");
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!connected) return;
    let live = true;
    setError(null);
    call("files.read", { threadId, path }, 60_000).then(
      (p) => live && setPreview(p),
      (e: unknown) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [connected, threadId, path]);
  const lines = useMemo(() => (preview?.kind === "text" ? linesOf(fileSpans(path, preview.content ?? "")) : []), [preview, path]);

  if (error)
    return (
      <View style={{ padding: 16 }}>
        <ErrorNote text={error} />
      </View>
    );
  if (!preview) return <ActivityIndicator color={c.inkMute} style={{ marginTop: 48 }} />;
  if (preview.kind === "image" && preview.dataUrl)
    return (
      <ScrollView maximumZoomScale={5} contentContainerStyle={{ flexGrow: 1, padding: 16 }}>
        <Image source={{ uri: preview.dataUrl }} style={{ flex: 1, minHeight: 240 }} contentFit="contain" accessibilityLabel={nameOf(path)} />
      </ScrollView>
    );
  if (preview.kind !== "text") return <Empty icon="file" title={preview.kind === "large" ? t.files.large(bytesOf(preview.size, t)) : t.files.binary} />;
  return (
    <FlatList
      data={lines}
      keyExtractor={(_, i) => String(i)}
      initialNumToRender={40}
      contentContainerStyle={{ paddingTop: 8, paddingRight: 12, paddingBottom: bottom + 24 }}
      ListHeaderComponent={
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 16, paddingBottom: 8 }}>
          <Text size="xs" tone="inkMute">
            {preview.truncated ? t.files.truncated : bytesOf(preview.size, t)}
          </Text>
          <CopyButton text={preview.content ?? ""} />
        </View>
      }
      renderItem={({ item, index }) => <CodeLine spans={item} number={index + 1} digits={String(lines.length).length} />}
    />
  );
}
