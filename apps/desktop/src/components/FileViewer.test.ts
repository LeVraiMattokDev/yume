/** @vitest-environment happy-dom */
import { createRoot } from "react-dom/client";
import { ToolImagePreview } from "./ToolImagePreview.tsx";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { streamSource } from "../lib/paths.ts";
import type { FileView } from "@yume/protocol";
import { PreviewPane } from "./FileViewer.tsx";
import * as playback from "../lib/use-media-playback.ts";
import page from "../../index.html?raw";

vi.mock("./ReviewNote.tsx", () => ({ useReview: () => () => {}, ReviewButton: () => null }));
const call = vi.hoisted(() => vi.fn());
vi.mock("../state/store.ts", () => ({ useHere: () => true, call, attempt: vi.fn() }));
vi.mock("../i18n/index.ts", async () => {
  const { en } = await import("../i18n/en.ts");
  return { useT: () => en, getT: () => en };
});

function inline(preview: FileView, src?: string, framed = false) {
  return renderToStaticMarkup(createElement(PreviewPane, {
    target: { threadId: "one", path: preview.path, line: 2 }, version: 1, preview, src, framed, onClose: () => {},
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
  const { src } = streamSource("ws://localhost:1234/ws", "a".repeat(64), true, true);
  const html = inline({ kind: "pdf", path: "doc.pdf", size: 100, ticket: "ticket", canOpen: true }, src);
  expect(html).toContain('type="application/pdf"');
  expect(html).toContain('data="http://localhost:1234/file/pdf/' + "a".repeat(64) + '"');
  expect(html).not.toContain("<iframe");
  expect(page).toContain('<meta name="referrer" content="no-referrer"');
});

it.each(["image", "audio", "video", "pdf"] as const)("keeps remote %s inside a daemon preview frame", (kind) => {
  const ticket = "a".repeat(64);
  const { src, framed } = streamSource("wss://remote.example:8888/team/ws", ticket, kind === "pdf", true);
  const html = inline({ kind, path: "document", size: 100, ticket, canOpen: false }, src, framed);
  expect(html).toContain('<iframe');
  expect(html).toContain('src="https://remote.example:8888/team/file/frame/' + ticket + '"');
  expect(html).toContain('referrerPolicy="no-referrer"');
  expect(html).not.toMatch(/<(?:img|video|audio|object)\b/);
  if (kind !== "pdf") expect(html).toContain('sandbox="allow-same-origin"');
});

it.each(["audio", "video"] as const)("keeps %s unmounted while checking and when unsupported", (kind) => {
  const probe = vi.spyOn(playback, "useMediaPlayback");
  try {
    for (const supported of [undefined, false]) {
      probe.mockReturnValue(supported);
      for (const framed of [false, true]) {
        const html = inline({ kind, path: "clip", size: 100, ticket: "ticket", canOpen: true }, "/file/ticket", framed);
        expect(html).not.toMatch(/<(?:audio|video|iframe)\b/);
        expect(html).toContain("Open with system app");
      }
    }
    expect(probe).toHaveBeenCalledWith(true);
  } finally {
    probe.mockRestore();
  }
});

it.each(["audio", "video"] as const)("opens local %s from the unsupported playback notice", async (kind) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const probe = vi.spyOn(playback, "useMediaPlayback").mockReturnValue(false);
  const host = document.createElement("div");
  const root = createRoot(host);
  const path = kind === "audio" ? "voice.mp3" : "clip.mp4";
  try {
    await act(() => root.render(createElement(PreviewPane, {
      target: { threadId: "one", path }, version: 1, onClose: () => {}, src: "/file/ticket",
      preview: { kind, path, size: 100, ticket: "ticket", canOpen: true },
    })));
    const notice = host.querySelector("p");
    expect(notice?.textContent).toBe("This file could not be previewed.");
    const open = Array.from(notice!.nextElementSibling!.querySelectorAll("button")).find((b) => b.textContent === "Open with system app");
    expect(open?.disabled).toBe(false);
    call.mockClear();
    open!.click();
    expect(call).toHaveBeenCalledWith("files.system", { threadId: "one", path, action: "open" });
  } finally {
    act(() => root.unmount());
    probe.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("displays the PNG returned for an external v6f.jpg tool image", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const path = "/tmp/v6f.jpg";
  const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABEAIAAADA54+dAAAADUlEQVR4nGP4/58BCAAK/AH/E8mFCQAAAABJRU5ErkJggg==";
  call.mockResolvedValueOnce({ kind: "image", path, dataUrl });
  try {
    await act(async () => root.render(createElement(ToolImagePreview, { threadId: "one", image: { kind: "external", path } })));
    expect(call).toHaveBeenCalledWith("files.read", { threadId: "one", path });
    expect(host.querySelector("img")?.src).toBe(dataUrl);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
