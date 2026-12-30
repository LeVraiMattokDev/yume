import { SpringButton } from "../src/ui/SpringButton.tsx";
import { BakuFace } from "../src/ui/BakuFace.tsx";
import { Glass, GlassPanel } from "../src/ui/Glass.tsx";
import { AgentMark } from "../src/ui/AgentMark.tsx";
import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, SectionList, TextInput, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Swipeable from "react-native-gesture-handler/ReanimatedSwipeable";
import { useIsFocused, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MessageHit, Thread } from "@yume/protocol";
import { t } from "../src/i18n/index.ts";
import { ageOf, sectionsOf, type ThreadLine, type ThreadSection } from "../src/lib/format.ts";
import { useMessageSearch } from "../src/lib/message-search.ts";
import { archiveThread, errorText, reopenThread, retryThreads, useApp } from "../src/state/store.ts";
import { askArchive } from "../src/ui/archive.ts";
import { ConnectionBar } from "../src/ui/Connection.tsx";
import { Icon } from "../src/ui/Icon.tsx";
import { Empty, ErrorNote, FONT, IconButton, tap, Text } from "../src/ui/kit.tsx";
import { alpha, PALETTES, RADIUS, WHITE } from "../src/ui/palette.ts";
import { Moon, SkyBackground } from "../src/ui/Sky.tsx";
import { useColors } from "../src/ui/theme.tsx";

export default function Home() {
  const paired = useApp((s) => s.computers.length > 0);
  return paired ? <Threads /> : <Welcome />;
}

function Welcome() {
  const router = useRouter();
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, paddingTop: top + 24, paddingBottom: bottom + 24, paddingHorizontal: 28 }}>
      <SkyBackground />
      <View style={{ flex: 1, justifyContent: "center", gap: 16 }}>
        <Moon size={88} />
        <Text size="2xl" font="display" color={WHITE} accessibilityRole="header">
          {t.mobile.welcome}
        </Text>
        <Text color={alpha(WHITE, 0.92)} style={{ maxWidth: 340 }}>
          {t.mobile.welcomeHint}
        </Text>
      </View>
      <View style={{ gap: 14 }}>
        <SpringButton
          accessibilityRole="button"
          accessibilityLabel={t.mobile.pair}
          onPress={() => router.push("/pair")}
          style={{ alignSelf: "center", maxWidth: "100%", minHeight: 54, borderRadius: RADIUS.control, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: WHITE, paddingHorizontal: 18 }}
        >
          <Icon name="screen" size={18} color={PALETTES.day.ink} />
          <Text size="sm" font="medium" color={PALETTES.day.ink}>
            {t.mobile.pair}
          </Text>
        </SpringButton>
        <Text size="xs" color={alpha(WHITE, 0.88)} style={{ textAlign: "center" }}>
          {t.mobile.pairWhere}
        </Text>
      </View>
    </View>
  );
}

/** The minutes go by while the list is on screen. */
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [focused, everyMs]);
  return now;
}

function Threads() {
  const c = useColors();
  const router = useRouter();
  const { top, bottom } = useSafeAreaInsets();
  const threads = useApp((s) => s.threads);
  const comparisons = useApp((s) => s.comparisons);
  const bakusEnabled = useApp((s) => s.settings?.bakus);
  const projects = useApp((s) => s.projects);
  const approvals = useApp((s) => s.approvals);
  const listError = useApp((s) => s.listError);
  const connected = useApp((s) => s.connection.state === "open");
  const loaded = useApp((s) => s.loaded);
  const computer = useApp((s) => s.computers.find((x) => x.id === s.computerId));
  const [query, setQuery] = useState("");
  const [archive, setArchive] = useState(false);
  const now = useNow();
  const search = useMessageSearch(query);

  const sections = useMemo(() => {
    const visible = bakusEnabled ? threads : threads.filter((thread) => !thread.bakuId);
    const found = sectionsOf(visible, query, now);
    const titled = new Set(found.flatMap((s) => s.lines.map((l) => l.thread.id)));
    const extras: ListLine[] = search.hits.flatMap((hit) => {
      if (titled.has(hit.threadId)) return [];
      const thread = visible.find((item) => item.id === hit.threadId);
      if (!thread) return [];
      titled.add(hit.threadId);
      return [{ thread, nested: false, hit }];
    });
    const next: ListSection[] = found.map((s) => ({ ...s, count: s.lines.length, data: s.key === "archive" && !archive && !query.trim() ? [] : s.lines }));
    if (extras.length) next.push({ key: "messages", title: t.palette.messages, count: extras.length, data: extras });
    return next;
  }, [threads, query, now, archive, bakusEnabled, search.hits]);
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.scratch ? null : p.name])), [projects]);
  const asking = useMemo(() => new Set(approvals.map((a) => a.threadId)), [approvals]);

  return (
    <View style={{ flex: 1, backgroundColor: c.skyZenith }}>
      <SkyBackground />
      <View style={{ paddingTop: top + 6, paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable accessibilityRole="button" accessibilityHint={t.sidebar.switchDaemon} onPress={() => router.push("/settings")} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingLeft: 4 }}>
            <Moon size={34} />
            <View style={{ flex: 1 }}>
              <Text size="lg" font="display" color={WHITE} accessibilityRole="header">
                Yume
              </Text>
              <Text size="2xs" color={alpha(WHITE, 0.9)} numberOfLines={1}>
                {computer?.name ?? ""}
              </Text>
            </View>
          </Pressable>
          {comparisons.length > 0 && (
            <Pressable accessibilityRole="button" onPress={() => router.push("/compare")}
              style={{ minHeight: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 5 }}>
              <Icon name="compare" color={WHITE} />
              <Text size="sm" font="medium" color={WHITE}>{t.compare.name}</Text>
            </Pressable>
          )}
          <IconButton icon="settings" label={t.settings.title} color={WHITE} onPress={() => router.push("/settings")} />
        </View>
        <GlassPanel radius={RADIUS.control} night tint={alpha(c.skyZenith, 0.32)} fallback={alpha(WHITE, 0.18)} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 44, borderRadius: RADIUS.control, paddingLeft: 12 }}>
          <Icon name="search" color={WHITE} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t.sidebar.search}
            placeholderTextColor={alpha(WHITE, 0.85)}
            selectionColor={WHITE}
            returnKeyType="search"
            autoCorrect={false}
            maxFontSizeMultiplier={1.4}
            accessibilityLabel={t.sidebar.search}
            style={{ flex: 1, height: 44, paddingVertical: 0, color: WHITE, fontFamily: FONT.regular, fontSize: 16 }}
          />
          {query !== "" && <IconButton icon="close" label={t.common.close} color={WHITE} onPress={() => setQuery("")} />}
        </GlassPanel>
      </View>

      <View style={{ flex: 1, borderTopLeftRadius: RADIUS.panel, borderTopRightRadius: RADIUS.panel, backgroundColor: c.cloud, overflow: "hidden" }}>
        <ConnectionBar />
        {connected && listError && <ErrorNote text={listError} onRetry={retryThreads} />}
        <SectionList<ListLine, ListSection>
          sections={sections}
          keyExtractor={(line) => line.thread.id}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: bottom + 120, flexGrow: 1 }}
          ListHeaderComponent={approvals.length > 0 && !query ? <Asking /> : undefined}
          ListEmptyComponent={
            listError && connected ? undefined : loaded || query ? (
              query ? (
                <Empty icon="search" title={search.pending ? t.palette.searching : t.mobile.noResult} />
              ) : (
                <Empty icon="sparkle" title={t.mobile.noThreads} hint={t.mobile.noThreadsHint} />
              )
            ) : connected ? <Empty icon="refresh" title={t.common.loading} /> : undefined
          }
          renderSectionHeader={({ section }) =>
            section.key === "messages" ? (
              <Text size="xs" font="medium" tone="inkMute" accessibilityRole="header" style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 6 }}>
                {t.palette.messages}
              </Text>
            ) : section.key === "archive" ? (
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: archive }} onPress={() => setArchive(!archive)} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 }}>
                <Text size="xs" font="medium" tone="inkMute">
                  {`${t.mobile.archive} (${section.count})`}
                </Text>
                {!query && <Icon name={archive ? "down" : "right"} size={14} color={c.inkMute} />}
              </Pressable>
            ) : query ? null : (
              <Text size="xs" font="medium" tone="inkMute" accessibilityRole="header" style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 6 }}>
                {section.key === "bakus" ? t.baku.title : t.mobile[section.key]}
              </Text>
            )
          }
          renderItem={({ item }) => <ThreadRow line={item} project={names.get(item.thread.projectId) ?? null} asking={asking.has(item.thread.id)} now={now} hit={item.hit} />}
        />
        <SpringButton
          accessibilityRole="button"
          accessibilityLabel={t.sidebar.newThread}
          onPress={() => router.push("/new")}
          style={{ position: "absolute", right: 18, bottom: bottom + 18, height: 56, paddingHorizontal: 20, borderRadius: RADIUS.full, flexDirection: "row", alignItems: "center", gap: 8, boxShadow: `0 8px 20px ${alpha(c.nightDeep, 0.28)}` }}
        >
          <Glass interactive radius={28} tint={c.sky} fallback={c.sky} />
          <Icon name="plus" size={22} color={WHITE} />
          <Text size="sm" font="medium" color={WHITE}>
            {t.sidebar.newThread}
          </Text>
        </SpringButton>
      </View>
    </View>
  );
}

/** Agents that wait for an answer: the one that waits the longest is a tap away. */
function Asking() {
  const c = useColors();
  const router = useRouter();
  const approvals = useApp((s) => s.approvals);
  const first = approvals[0]!;
  const title = useApp((s) => s.threads.find((x) => x.id === first.threadId)?.title);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/thread/[id]", params: { id: first.threadId } })}
      style={({ pressed }) => ({ marginHorizontal: 12, marginTop: 6, padding: 12, borderRadius: RADIUS.control, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed ? 0.8 : 1 })}
    >
      <Glass interactive radius={RADIUS.control} tint={alpha(c.glow, 0.22)} fallback={alpha(c.glow, 0.22)} />
      <Icon name="shield" size={22} color={c.ink} />
      <View style={{ flex: 1 }}>
        <Text size="sm" font="medium">
          {t.approvals.waiting(approvals.length)}
        </Text>
        {title && (
          <Text size="xs" tone="inkSoft" numberOfLines={1}>
            {title}
          </Text>
        )}
      </View>
      <Icon name="right" color={c.inkSoft} />
    </Pressable>
  );
}

/** What the thread is up to, in one dot. */
function StateDot({ thread, asking }: { thread: Thread; asking: boolean }) {
  const c = useColors();
  const busy = thread.status === "running" || thread.status === "compacting";
  const still = useReducedMotion();
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = busy && !still ? withRepeat(withTiming(0.35, { duration: 700 }), -1, true) : 1;
  }, [busy, still, pulse]);
  const motion = useAnimatedStyle(() => ({ opacity: pulse.value }));
  const [color, label] = asking ? [c.glow, t.sidebar.needsApproval] : busy ? [c.sky, t.common.running] : thread.status === "error" ? [c.ember, t.common.error] : [null, undefined];
  // A new view for each color: Android forgets the rounded corners of one that was transparent.
  return <Animated.View key={color} accessible={Boolean(label)} accessibilityLabel={label} style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color ?? "transparent" }, motion]} />;
}

interface ListLine extends ThreadLine {
  hit?: MessageHit;
}

interface ListSection {
  key: ThreadSection["key"] | "messages";
  title?: string;
  count: number;
  data: ListLine[];
}

function ThreadRow({ line: { thread, nested }, project, asking, now, hit }: { line: ListLine; project: string | null; asking: boolean; now: number; hit?: MessageHit }) {
  const c = useColors();
  const router = useRouter();
  const baku = useApp((s) => thread.bakuId ? s.bakus.find((b) => b.id === thread.bakuId) : undefined);
  const archived = thread.archivedAt !== null;
  const failed = (e: unknown) => Alert.alert(t.common.error, errorText(e));
  const toggle = () => {
    tap();
    if (archived) reopenThread(thread.id).catch(failed);
    else askArchive(thread, () => void archiveThread(thread).catch(failed));
  };
  const what = asking ? t.sidebar.needsApproval : thread.status === "error" ? t.notify.failed : [thread.bakuId ? baku?.job || t.baku.noJob : project ?? t.welcome.noProject, thread.worktree?.branch].filter(Boolean).join(" · ");
  return (
    <Swipeable
      enabled={!thread.bakuId}
      friction={2}
      rightThreshold={48}
      overshootRight={false}
      renderRightActions={(_progress, _drag, row) => (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Pressable
            accessible={false}
            onPress={() => {
              row.close();
              toggle();
            }}
            style={{ width: 96, alignItems: "center", justifyContent: "center", gap: 2, backgroundColor: c.cloudLine }}
          >
            <Icon name="archive" color={c.inkSoft} />
            <Text size="2xs" tone="inkSoft">
              {archived ? t.sidebar.reopen : t.sidebar.archive}
            </Text>
          </Pressable>
        </View>
      )}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: "/thread/[id]", params: { id: thread.id } })}
        onLongPress={() => {
          tap();
          router.push({ pathname: "/thread/[id]/menu", params: { id: thread.id } });
        }}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 60, paddingLeft: nested ? 34 : 14, paddingRight: 20, paddingVertical: 9, backgroundColor: pressed ? c.cloudLine : c.cloud })}
      >
        {thread.bakuId ? <BakuFace look={baku?.look} busy={asking || thread.status === "running"} /> : <AgentMark id={thread.providerId} />}
        <StateDot thread={thread} asking={asking} />
        <View style={{ flex: 1 }}>
          <Text size={nested ? "sm" : "base"} tone={archived ? "inkSoft" : "ink"} numberOfLines={1}>
            {baku?.name ?? thread.title}
          </Text>
          <Text size="xs" tone={thread.status === "error" && !asking ? "emberInk" : "inkMute"} numberOfLines={hit ? 2 : 1}>
            {hit ? `${hit.before}${hit.match}${hit.after}`.replace(/\s+/g, " ").trim() : what}
          </Text>
        </View>
        <Text size="xs" tone="inkMute">
          {ageOf(thread.updatedAt, now, t)}
        </Text>
      </Pressable>
    </Swipeable>
  );
}
