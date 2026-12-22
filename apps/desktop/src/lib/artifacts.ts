import { ARTIFACT_WRITES, type Artifact, type ArtifactKind, type MessagePart } from "@yume/protocol";
import { slugOf } from "./thread-markdown.ts";

type ToolPart = Extract<MessagePart, { kind: "tool" }>;

const WRITES: string[] = Object.values(ARTIFACT_WRITES);

/** A call that makes or changes an artifact: its card says what came out of it. */
export const isArtifactWrite = (part: MessagePart): part is ToolPart => part.kind === "tool" && WRITES.includes(part.name);

/** Name for highlight.js; undefined: plain text. */
export function languageOfArtifact({ kind, language }: Pick<Artifact, "kind" | "language">): string | undefined {
  if (kind === "html" || kind === "svg") return "xml";
  return kind === "markdown" ? "markdown" : (language ?? undefined);
}

/** Usual extension of the languages agents name in full. */
const EXTENSIONS: Record<string, string> = {
  bash: "sh",
  csharp: "cs",
  dockerfile: "dockerfile",
  golang: "go",
  javascript: "js",
  kotlin: "kt",
  markdown: "md",
  plaintext: "txt",
  powershell: "ps1",
  python: "py",
  ruby: "rb",
  rust: "rs",
  shell: "sh",
  text: "txt",
  typescript: "ts",
  yaml: "yml",
};

export function artifactFileName({ title, kind, language }: Pick<Artifact, "title" | "kind" | "language">): string {
  // Code is often titled with its own file name.
  if (kind === "code" && /^[\w-][\w.-]*\.\w{1,10}$/.test(title)) return title;
  const name = language?.toLowerCase() ?? "";
  const ofCode = EXTENSIONS[name] ?? (/^[a-z0-9]{1,10}$/.test(name) ? name : "txt");
  const extension = kind === "code" ? ofCode : kind === "markdown" ? "md" : kind;
  return `${slugOf(title) || "artifact"}.${extension}`;
}

/** The document that shows a page or a drawing in the frame. Without a doctype, the browser would lay it out as in the nineties. */
export function framedDocument(kind: ArtifactKind, content: string): string {
  if (kind === "html") return /^\s*(<!--[\s\S]*?-->\s*)*<!doctype/i.test(content) ? content : `<!doctype html>\n${content}`;
  return `<!doctype html>
<meta charset="utf-8">
<style>html, body { height: 100%; margin: 0 } body { box-sizing: border-box; padding: 16px; display: grid; place-items: center } svg { max-width: 100%; max-height: calc(100vh - 32px); background: #fff }</style>
${content}`;
}

/** A drawing as an image, on white, which runs no script. The namespace is optional in a page, not there. */
export function drawingUrl(svg: string): string {
  const drawing = svg
    .slice(Math.max(0, svg.search(/<svg[\s>]/i)))
    .replace(/^<svg((?:"[^"]*"|'[^']*'|[^'">])*)>/i, (tag, attributes: string) => {
      const namespace = /\sxmlns=/.test(attributes) ? "" : ' xmlns="http://www.w3.org/2000/svg"';
      return tag.endsWith("/>") ? tag : `<svg${namespace}${attributes}><style>:root{background:#fff}</style>`;
    });
  return `data:image/svg+xml,${encodeURIComponent(drawing)}`;
}

/** Widths a page can be tried at; `fit`: the room there is. */
export const PAGE_WIDTHS = { fit: null, desktop: 1280, tablet: 820, phone: 390 } as const;
export type PageWidth = keyof typeof PAGE_WIDTHS;

/** Size of a page tried at some width, and how much it is shrunk to hold in the room there is. */
export function fitPage(width: PageWidth, room: { width: number; height: number }): { width: number; height: number; scale: number } {
  // A window wider than a desktop is one as well.
  const asked = width === "desktop" ? Math.max(PAGE_WIDTHS.desktop, room.width) : (PAGE_WIDTHS[width] ?? room.width);
  // Hidden, there is no room at all.
  const scale = room.width ? Math.min(1, room.width / asked) : 1;
  return { width: asked, height: room.height / scale, scale };
}

/** The browser's own remark about layouts, not a failure of the page. */
export const isPageError = (message: string) => !message.startsWith("ResizeObserver loop");
