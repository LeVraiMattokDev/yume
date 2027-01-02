import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Step, ToolPart } from "../lib/work.ts";
import { Work } from "./Work.tsx";

vi.mock("../state/store.ts", () => ({}));
vi.mock("../i18n/index.ts", async () => {
  const { en } = await import("../i18n/en.ts");
  return { useT: () => en };
});

const read: ToolPart = { kind: "tool", toolId: "a", category: "read", name: "Read", status: "done", title: "Read · photo.jpg", images: [{ kind: "unavailable" }] };
const render = (steps: Step[], opened = {}) =>
  renderToStaticMarkup(createElement(Work, { threadId: "thread", steps, start: 0, live: false, opened, onOpen: () => {} }));

it("shows image-only steps alone and inside work, respecting an explicit collapse", () => {
  const single = [{ part: read }];
  expect(render(single)).toContain("Image unavailable");
  expect(render([{ part: { kind: "reasoning", text: "Inspecting" } }, ...single])).toContain("Image unavailable");
  expect(render([...single, { part: { ...read, toolId: "b", images: undefined } }])).toContain("Image unavailable");
  expect(render(single, { a: false })).not.toContain("Image unavailable");
});

it("never embeds a web address as an image source", () => {
  const html = render([{ part: { ...read, images: [{ kind: "remote", url: "https://example.org/photo.jpg" }] } }]);
  expect(html).toContain("Open external image");
  expect(html).not.toContain("<img");
});
