import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { streamUrl } from "../lib/paths.ts";
import type { FileView } from "@yume/protocol";
import { PreviewPane } from "./FileViewer.tsx";
import page from "../../index.html?raw";

vi.mock("./ReviewNote.tsx", () => ({ useReview: () => () => {}, ReviewButton: () => null }));
vi.mock("../state/store.ts", () => ({ useHere: () => true }));
vi.mock("../i18n/index.ts", async () => {
  const { en } = await import("../i18n/en.ts");
  return { useT: () => en, getT: () => en };
});

function inline(preview: FileView, src?: string) {
  return renderToStaticMarkup(createElement(PreviewPane, {
    target: { threadId: "one", path: preview.path, line: 2 }, version: 1, preview, src, onClose: () => {},
  }));
}

it("keeps media and binary previews in the split with an expand control", () => {
  const video = inline({ kind: "video", path: "clip.mp4", size: 100, ticket: "ticket", canOpen: true }, "/file/ticket");
  expect(video).toContain("<section");
  expect(video).toContain("<video");
  expect(video).toContain("Expand preview");
  expect(video).toContain("Open with system app");
  const binary = inline({ kind: "binary", path: "test.exe", size: 100, canOpen: false });
  expect(binary).toContain("Show in folder");
  expect(binary).not.toContain("Open with system app");
});

it("keeps the source gutter, selected line, editor and copy controls in Files", () => {
  const html = inline({ kind: "text", path: "code.ts", size: 4, content: "a\nb", truncated: false, canOpen: false });
  expect(html).toContain("data-review-gutter");
  expect(html).toContain('data-file-line="2"');
  expect(html).toContain("Copy path");
  expect(html).toContain("Open in editor");
});

it("embeds only the PDF ticket route with a typed object, no frame and no referrer", () => {
  const src = streamUrl("ws://localhost:1234/ws", "ticket", true);
  const html = inline({ kind: "pdf", path: "doc.pdf", size: 100, ticket: "ticket", canOpen: true }, src);
  expect(html).toContain('type="application/pdf"');
  expect(html).toContain('data="http://localhost:1234/file/pdf/ticket"');
  expect(html).not.toContain("<iframe");
  expect(page).toContain('<meta name="referrer" content="no-referrer"');
});
