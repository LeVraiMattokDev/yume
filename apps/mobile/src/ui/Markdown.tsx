import { memo, useMemo, type ReactNode } from "react";
import { ScrollView, Text as NativeText, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { marked, type Token, type Tokens } from "marked";
import { soFar } from "@yume/desktop/src/lib/streaming.ts";
import { t } from "../i18n/index.ts";
import { CodeBlock } from "./Code.tsx";
import { Icon } from "./Icon.tsx";
import { FONT, Text, textStyle, type Size } from "./kit.tsx";
import { alpha, RADIUS, type Colors } from "./palette.ts";
import { useColors } from "./theme.tsx";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", "#39": "'" };
const plain = (text: string) => text.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ENTITIES[name]!);

interface Tools {
  c: Colors;
  /** A link that is not of the web: a file of the thread. */
  onFile?: (href: string) => void;
}

function inline(tokens: Token[] | undefined, tools: Tools): ReactNode {
  const { c, onFile } = tools;
  return tokens?.map((token, i) => {
    switch (token.type) {
      case "strong":
        return (
          <NativeText key={i} style={{ fontFamily: FONT.bold }}>
            {inline(token.tokens, tools)}
          </NativeText>
        );
      case "em":
        return (
          <NativeText key={i} style={{ fontStyle: "italic" }}>
            {inline(token.tokens, tools)}
          </NativeText>
        );
      case "del":
        return (
          <NativeText key={i} style={{ textDecorationLine: "line-through" }}>
            {inline(token.tokens, tools)}
          </NativeText>
        );
      case "codespan":
        return (
          <NativeText key={i} style={{ fontFamily: FONT.mono, fontSize: 13.5, backgroundColor: c.cloudLine, color: c.skyInk }}>
            {plain((token as Tokens.Codespan).text)}
          </NativeText>
        );
      case "br":
        return "\n";
      case "image":
      case "link": {
        const { href } = token as Tokens.Link;
        const web = /^https?:\/\//i.test(href);
        const words = token.type === "link" ? inline(token.tokens, tools) : (token as Tokens.Image).text || href;
        if (!web && !onFile) return <NativeText key={i}>{words}</NativeText>;
        const go = () => (web ? void WebBrowser.openBrowserAsync(href).catch(() => {}) : onFile?.(href));
        return (
          <NativeText key={i} accessibilityRole="link" onPress={go} style={{ color: c.skyInk, textDecorationLine: "underline", textDecorationColor: alpha(c.skyInk, 0.35) }}>
            {words}
          </NativeText>
        );
      }
      default:
        return "tokens" in token && token.tokens ? <NativeText key={i}>{inline(token.tokens, tools)}</NativeText> : plain("text" in token ? String(token.text) : token.raw);
    }
  });
}

const HEADINGS: Size[] = ["xl", "lg", "base"];

function Block({ token, tools, live }: { token: Token; tools: Tools; live: boolean }): ReactNode {
  const { c } = tools;
  const prose = [textStyle("md"), { color: c.ink }];
  switch (token.type) {
    case "space":
    case "def":
      return null;
    case "heading": {
      const { depth } = token as Tokens.Heading;
      return (
        <NativeText selectable accessibilityRole="header" style={[textStyle(HEADINGS[depth - 1] ?? "base", "bold"), { color: c.ink, marginTop: 6 }]}>
          {inline(token.tokens, tools)}
        </NativeText>
      );
    }
    case "code": {
      const { text, lang } = token as Tokens.Code;
      const language = lang?.trim().split(/\s+/)[0];
      // An interface drawn by the agent: it runs in the app of the computer.
      if (language === "ui") return <Drawn />;
      return <CodeBlock code={text} language={language} live={live} />;
    }
    case "blockquote":
      return (
        <View style={{ borderLeftWidth: 3, borderLeftColor: c.cloudShade, paddingLeft: 12 }}>
          <Blocks tokens={(token as Tokens.Blockquote).tokens} tools={tools} live={live} />
        </View>
      );
    case "list": {
      const { ordered, start, items } = token as Tokens.List;
      return (
        <View style={{ gap: 6 }}>
          {items.map((item, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8 }}>
              {item.task ? (
                <View style={{ paddingTop: 2 }}>
                  <Icon name={item.checked ? "check" : "stop"} size={18} color={item.checked ? c.leafInk : c.cloudShade} />
                </View>
              ) : (
                <NativeText style={[textStyle("md"), { color: c.inkMute, minWidth: 14, textAlign: "right", fontVariant: ["tabular-nums"] }]}>{ordered ? `${Number(start || 1) + i}.` : "•"}</NativeText>
              )}
              <View style={{ flex: 1 }}>
                <Blocks tokens={item.tokens} tools={tools} live={live} />
              </View>
            </View>
          ))}
        </View>
      );
    }
    case "table":
      return <Table token={token as Tokens.Table} tools={tools} />;
    case "hr":
      return <View style={{ height: 1, backgroundColor: c.cloudShade, marginVertical: 6 }} />;
    default:
      // Paragraphs, text of an item, and HTML, which is shown as it is written.
      return (
        <NativeText selectable style={prose}>
          {token.type !== "html" && "tokens" in token && token.tokens ? inline(token.tokens, tools) : plain("text" in token ? String(token.text).trimEnd() : token.raw)}
        </NativeText>
      );
  }
}

function Drawn() {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: RADIUS.control, backgroundColor: c.cloudLine }}>
      <Icon name="sparkle" color={c.inkMute} />
      <View style={{ flex: 1 }}>
        <Text size="sm">{t.chatUi.title}</Text>
        <Text size="xs" tone="inkMute">
          {t.mobile.onComputer}
        </Text>
      </View>
    </View>
  );
}

/** Columns as wide as their words need, up to a point; the table slides when it is wider than the screen. */
function Table({ token, tools }: { token: Tokens.Table; tools: Tools }) {
  const { c } = tools;
  const widths = token.header.map((head, col) => {
    const longest = Math.max(head.text.length, ...token.rows.map((row) => row[col]?.text.length ?? 0));
    return Math.min(240, Math.max(64, longest * 8 + 24));
  });
  const line = (cells: Tokens.TableCell[], head: boolean, key: number) => (
    <View key={key} style={{ flexDirection: "row", borderTopWidth: head ? 0 : 1, borderTopColor: c.cloudLine, backgroundColor: head ? c.cloudLine : undefined }}>
      {cells.map((cell, i) => (
        <NativeText key={i} selectable style={[textStyle("sm", head ? "medium" : "regular"), { width: widths[i], paddingHorizontal: 12, paddingVertical: 8, color: c.ink, textAlign: cell.align ?? "left" }]}>
          {inline(cell.tokens, tools)}
        </NativeText>
      ))}
    </View>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={{ borderRadius: RADIUS.control, borderWidth: 1, borderColor: c.cloudShade, overflow: "hidden" }}>
        {line(token.header, true, -1)}
        {token.rows.map((row, i) => line(row, false, i))}
      </View>
    </ScrollView>
  );
}

const Blocks = ({ tokens, tools, live }: { tokens: Token[]; tools: Tools; live: boolean }) => (
  <View style={{ gap: 12 }}>
    {tokens.map((token, i) => (
      <Block key={i} token={token} tools={tools} live={live && i === tokens.length - 1} />
    ))}
  </View>
);

/** A reply. While it is `live`, what its end leaves open (bold, code, a link) is closed for the time being. */
export const Markdown = memo(function Markdown({ text, live = false, onFile }: { text: string; live?: boolean; onFile?: (href: string) => void }) {
  const c = useColors();
  const tokens = useMemo(() => marked.lexer(live ? soFar(text) : text, { gfm: true }), [text, live]);
  const tools = useMemo(() => ({ c, onFile }), [c, onFile]);
  return <Blocks tokens={tokens} tools={tools} live={live} />;
});
