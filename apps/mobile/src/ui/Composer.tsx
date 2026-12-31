import { matchPrompts, promptQuery } from "@yume/desktop/src/lib/composer-input.ts";
import { SpringButton } from "./SpringButton.tsx";
import { Glass, GlassPanel } from "./Glass.tsx";
import { AgentMark } from "./AgentMark.tsx";
import { useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Keyboard, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { MAX_MESSAGE, type SendDelivery, type Thread } from "@yume/protocol";
import { t } from "../i18n/index.ts";
import { choiceOf, effortLabel, modelLabel } from "../lib/choices.ts";
import { openSystemSettings } from "../lib/notifications.ts";
import { MAX_PICTURES, pickPhotos, takePhoto } from "../lib/pictures.ts";
import { call, errorText, getState, NO_DRAFT, setDraft, useApp, type Picture } from "../state/store.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { ask, FONT, IconButton, tap, Text } from "./kit.tsx";
import { RADIUS, WHITE } from "./palette.ts";
import { useColors } from "./theme.tsx";

/** A choice of the thread, in a word. */
export function Chip({ providerId, icon, label, title, onPress }: { providerId?: string | null; icon?: IconName; label: string; title: string; onPress: () => void }) {
  const c = useColors();
  return (
    <SpringButton
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${label}`}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34, maxWidth: 220, paddingLeft: 10, paddingRight: 6, borderRadius: RADIUS.full }}
    >
      <Glass interactive radius={17} fallback={c.cloudLine} />
      {providerId && <AgentMark id={providerId} size={16} />}
      {icon && <Icon name={icon} size={15} color={c.inkMute} />}
      <Text size="xs" font="medium" tone="inkSoft" numberOfLines={1} style={{ flexShrink: 1 }}>
        {label}
      </Text>
      <Icon name="down" size={14} color={c.inkMute} />
    </SpringButton>
  );
}

/** Round button on the right: what the thumb is there for. `waiting`: what it asked for is on its way (a worktree takes a while to check out). */
function Round({ icon, label, disabled, quiet, waiting, onPress }: { icon: IconName; label: string; disabled?: boolean; quiet?: boolean; waiting?: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <SpringButton
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy: waiting }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={{ width: 44, height: 44, borderRadius: RADIUS.full, alignItems: "center", justifyContent: "center", backgroundColor: quiet ? c.cloudLine : c.sky, opacity: waiting ? 1 : disabled ? 0.4 : 1 }}
    >
      {waiting ? <ActivityIndicator color={WHITE} /> : <Icon name={icon} size={22} color={quiet ? c.inkSoft : WHITE} />}
    </SpringButton>
  );
}

/** Asks where a picture comes from. */
function askSource(onCamera: () => void, onLibrary: () => void) {
  const { photo, library } = t.mobile;
  if (Platform.OS === "ios") {
    ActionSheetIOS.showActionSheetWithOptions({ options: [photo, library, t.common.cancel], cancelButtonIndex: 2 }, (i) => (i === 0 ? onCamera() : i === 1 && onLibrary()));
  } else Alert.alert(t.composer.attachments, undefined, [{ text: t.common.cancel, style: "cancel" }, { text: library, onPress: onLibrary }, { text: photo, onPress: onCamera }], { cancelable: true });
}

/** Writes to a thread, or starts one. A message that could not leave is still here, with the reason. */
export function Composer({ draftKey, thread, placeholder, autoFocus, disabled, onSend }: { draftKey: string; /** None yet for a new one. */ thread?: Thread; placeholder: string; autoFocus?: boolean; disabled?: boolean; onSend: (delivery: SendDelivery) => void }) {
  const c = useColors();
  const router = useRouter();
  const computerId = useApp((s) => s.computerId);
  const draft = useApp((s) => s.drafts[draftKey]) ?? NO_DRAFT;
  const providers = useApp((s) => s.providers);
  const next = useApp((s) => s.next);
  const connection = useApp((s) => s.connection);
  const connected = connection.state === "open";
  const needsUpdate = connected && draft.receipt && !connection.daemon.sendReceipts;
  const [error, setError] = useState<string | null>(null);

  const running = thread?.status === "running";
  const busy = running || thread?.status === "compacting";
  const suggestion = useApp((s) => {
    if (!thread || s.settings?.replySuggestions === false) return;
    const item = s.suggestions[thread.id];
    return item && s.messages[thread.id]?.at(-1)?.id === item.messageId ? item : undefined;
  });
  const [ignored, ignore] = useState<string | undefined>(undefined);
  const offer = !busy && !disabled && connected && !draft.sending && !draft.text && !draft.pictures.length && suggestion?.messageId !== ignored ? suggestion : undefined;
  const prompts = useApp((s) => s.settings?.prompts);
  const query = disabled || draft.sending || draft.text.startsWith("//") ? null : promptQuery(draft.text, draft.text.length);
  const matches = prompts && query !== null ? matchPrompts(prompts, query) : [];
  const written = draft.text.trim() !== "" || draft.pictures.length > 0;
  const tooLong = draft.text.length > MAX_MESSAGE;
  const canSend = written && connected && !needsUpdate && !disabled && !draft.sending && !tooLong;
  const sendError = typeof draft.error === "object" ? t.mobile.draftNotSaved : draft.error;
  const problem = needsUpdate ? t.mobile.errors.old : error ?? sendError ?? (tooLong && t.composer.tooLong);
  const choice = choiceOf(thread, next);
  const effort = effortLabel(providers, choice, t);
  const current = () => getState().computerId === computerId;
  const edit = (patch: Parameters<typeof setDraft>[1]) => setDraft(draftKey, patch, computerId);

  const choose = (what: "model" | "effort" | "mode") => {
    if (!current()) return;
    Keyboard.dismiss();
    router.push({ pathname: "/choose", params: { what, ...(thread ? { threadId: thread.id } : {}) } });
  };

  const send = (delivery: SendDelivery) => {
    if (!current()) return;
    tap();
    setError(null);
    onSend(delivery);
  };

  const attach = async (pick: () => Promise<Picture[] | null>) => {
    if (!current()) return;
    setError(null);
    try {
      const pictures = await pick();
      if (!pictures) {
        if (current()) ask(t.mobile.cameraOff, undefined, t.mobile.openSettings, openSystemSettings);
        return;
      }
      if (pictures.length) edit((before) => ({ pictures: [...before.pictures, ...pictures].slice(0, MAX_PICTURES) }));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const stop = () => {
    if (!current()) return;
    tap();
    call("threads.interrupt", { threadId: thread!.id }).catch((e: unknown) => setError(errorText(e)));
  };

  return (
    <GlassPanel radius={RADIUS.panel} fallback={c.cloudWarm} style={{ borderRadius: RADIUS.panel, borderWidth: 1, borderColor: c.cloudShade, padding: 6 }}>
      {problem && (
        <Text size="xs" tone="emberInk" accessibilityRole="alert" style={{ paddingHorizontal: 12, paddingTop: 6 }}>
          {problem}
        </Text>
      )}
      {draft.pictures.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 8 }}>
          {draft.pictures.map((picture, i) => (
            <View key={picture.uri}>
              <Image source={{ uri: picture.uri }} style={{ width: 64, height: 64, borderRadius: RADIUS.control }} contentFit="cover" accessibilityLabel={picture.name} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.composer.removeFile(picture.name)}
                hitSlop={10}
                onPress={() => edit({ pictures: draft.pictures.filter((_, at) => at !== i) })}
                style={{ position: "absolute", top: -6, right: -6, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: c.ink }}
              >
                <Icon name="close" size={14} color={c.cloud} />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      )}
      {matches.length > 0 && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" accessibilityLabel={t.prompts.title}
          style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
          {matches.map((prompt) => (
            <Pressable key={prompt.id} accessibilityRole="button" accessibilityHint={prompt.text}
              onPress={() => edit({ text: prompt.text })}
              style={{ minHeight: 44, maxWidth: 240, justifyContent: "center", backgroundColor: c.cloudLine, borderRadius: RADIUS.control, paddingHorizontal: 12 }}>
              <Text size="sm" font="medium" tone="skyInk" numberOfLines={1}>/{prompt.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {offer && (
        <Pressable accessibilityRole="button" accessibilityLabel={t.composer.insertSuggestion + " " + offer.text}
          style={{ paddingHorizontal: 12, paddingVertical: 10 }}
          onPress={() => {
            ignore(offer.messageId);
            edit({ text: offer.text });
          }}>
          <Text numberOfLines={2} style={{ color: c.inkMute }}>{offer.text}</Text>
        </Pressable>
      )}
      <TextInput
        value={draft.text}
        onChangeText={(text) => {
          if (text && suggestion) ignore(suggestion.messageId);
          edit({ text });
        }}
        placeholder={prompts?.length ? placeholder + " · / " + t.prompts.title : placeholder}
        accessibilityHint={prompts?.length ? t.prompts.hint : undefined}
        placeholderTextColor={c.inkMute}
        selectionColor={c.skyInk}
        multiline
        autoFocus={autoFocus}
        maxFontSizeMultiplier={1.6}
        accessibilityLabel={t.composer.message}
        style={{ minHeight: 44, maxHeight: 180, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8, fontFamily: FONT.regular, fontSize: 16, lineHeight: 23, color: c.ink, textAlignVertical: "top" }}
      />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <IconButton
          icon="plus"
          label={t.composer.attachFiles}
          disabled={draft.pictures.length >= MAX_PICTURES}
          style={{ width: 44, height: 44 }}
          onPress={() => askSource(() => void attach(takePhoto), () => void attach(() => pickPhotos(MAX_PICTURES - draft.pictures.length)))}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ gap: 6, alignItems: "center" }}>
          <Chip providerId={thread?.bakuId ? null : choice.providerId} title={t.models.picker} label={modelLabel(providers, choice, t)} onPress={() => choose("model")} />
          {effort && <Chip title={t.effort.label} label={effort} onPress={() => choose("effort")} />}
          {/* That of a Baku keeps it to its own folder. */}
          {!thread?.bakuId && <Chip title={t.modes.label} label={t.modes[choice.mode].label} onPress={() => choose("mode")} />}
        </ScrollView>
        {busy && written && <Round icon="queue" quiet label={t.composer.queueHint} disabled={!canSend} onPress={() => send("queue")} />}
        {running && !written ? (
          <Round icon="stop" label={t.composer.stop} disabled={!connected} onPress={stop} />
        ) : (
          <Round icon={running ? "steer" : "send"} label={running ? t.composer.steerHint : t.composer.send} waiting={draft.sending} disabled={!canSend} onPress={() => send(running ? "steer" : "auto")} />
        )}
      </View>
    </GlassPanel>
  );
}
