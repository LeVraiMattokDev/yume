import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { fileType } from "@yume/protocol";
import { fileLink, streamUrl } from "../lib/paths.ts";
import config from "../../src-tauri/tauri.conf.json?raw";
import { ReplyText, sourceLink } from "./Markdown.tsx";

vi.mock("../state/store.ts", () => ({ useApp: () => undefined }));
vi.mock("../i18n/index.ts", () => ({ useT: () => ({}) }));

const render = (text: string) => renderToStaticMarkup(createElement(ReplyText, { text, threadId: "one", messageId: "msg", part: 0 }));

it("renders local paths as buttons with the original labels", () => {
  for (const url of ["path/to/pub-fr.mp4", "/work/pub-fr.mp4", "file:///work/pub-fr.mp4", "workspace://pub-fr.mp4", "src/a.ts:12"]) {
    const html = render("[🎬 Voir la pub en français](" + url + ")");
    expect(html).toContain('<button type="button"');
    expect(html).toContain("🎬 Voir la pub en français</button>");
    expect(html).not.toContain("href=");
  }
  expect(render("[📦 Télécharger le montage modifiable](montage.zip)")).toContain('title="montage.zip"');
  expect(fileLink("file:///work/a%20b.ts#L42-L48")).toEqual({ path: "/work/a b.ts", line: 42 });
  expect(fileLink("workspace://src/a.ts:10:2")).toEqual({ path: "src/a.ts", line: 10 });
});

it("leaves unsafe links inert and never embeds external images", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,hello", "VbScript:hello", "file://host/path", "../outside"]) {
    expect(render("[link](" + url + ")")).not.toMatch(/<button|<a |<img/);
  }
  for (const url of ["http://example.org/", "https://example.org/image.jpg"]) {
    const html = render("[link](" + url + ") ![alt](" + url + ")");
    expect(html).toContain('href="' + url + '"');
    expect(html).not.toMatch(/<img|<link|<iframe/);
  }
});

it("classifies viewer formats and derives media URLs from the selected connection", () => {
  for (const [kind, extensions] of Object.entries({
    video: "MP4 webm mov m4v ogv", audio: "mp3 wav ogg m4a flac aac opus",
    image: "png jpg jpeg webp gif svg avif bmp", pdf: "pdf", binary: "zip tar gz tgz 7z rar dmg bin",
  })) for (const ext of extensions.split(" ")) expect(fileType("a." + ext)?.kind).toBe(kind);
  expect(fileType("code.ts")).toBeNull();
  expect(streamUrl("ws://localhost:1234/ws", "ticket")).toBe("http://localhost:1234/file/ticket");
  expect(streamUrl("wss://host/prefix/ws?secret=value", "ticket")).toBe("https://host/prefix/file/ticket");
});

it("renders links in user messages without enabling reply-only interfaces", async () => {
  const { Markdown } = await import("./Markdown.tsx");
  const html = renderToStaticMarkup(createElement(Markdown, { text: "[source](src/index.ts#L5)", threadId: "one" }));
  expect(html).toContain('title="src/index.ts"');
  expect(html).toContain("source</button>");
});

it("does not fetch even an unlabeled remote Markdown image and restricts the webview sources", () => {
  const html = render("![](https://example.org/pixel?data=secret)");
  expect(html).not.toMatch(/<img|<link|<iframe|<object|\ssrc=/);
  expect(html).toContain('href="https://example.org/pixel?data=secret"');
  const policy: string = JSON.parse(config).app.security.csp;
  const directives = policy.split(";").map((part) => part.trim());
  const local = "http://127.0.0.1:*/file/ http://localhost:*/file/";
  expect(directives).toContain("img-src 'self' data: blob: " + local);
  expect(directives).toContain("media-src 'self' " + local);
  expect(directives).toContain("object-src http://127.0.0.1:*/file/pdf/ http://localhost:*/file/pdf/");
});

it("routes source links to Files with the review line and keeps media and attachments in the viewer", () => {
  expect(sourceLink("file:///work/src/code.ts#L8", "/work")).toEqual({ path: "src/code.ts", line: 8 });
  expect(sourceLink("README.md", "/work")?.path).toBe("README.md");
  for (const path of ["/attachments/thread/a.txt", "photo.png", "clip.mp4", "audio.ogg", "a.pdf", "a.zip"]) {
    expect(sourceLink(path, "/work")).toBeNull();
  }
  expect(sourceLink("code.ts")).toBeNull();
});
