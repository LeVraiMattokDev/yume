import type { ServerResponse } from "node:http";
import { FRAME_KINDS, type FrameKind } from "@yume/protocol";
import { UI_PAGE } from "./chat-ui/page.ts";

/**
 * Where the pages written by agents run: static documents without token or data, framed by the app.
 *
 * Two documents, one in the other. The inner one runs the agent's code: sandboxed, so without an origin
 * of its own, and its policy blocks requests. It could still leave with data in an address by navigating,
 * which only the policy of its parent can forbid: that is what the outer document is for.
 */
const LIBRARIES = "https://cdnjs.cloudflare.com";

const SHELL_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; base-uri 'none'";

const PAGE_POLICY: Record<FrameKind, string> = {
  ui: "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'",
  artifact: [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${LIBRARIES}`,
    `style-src 'unsafe-inline' ${LIBRARIES} https://fonts.googleapis.com`,
    `font-src data: ${LIBRARIES} https://fonts.gstatic.com`,
    "img-src data: blob:",
    "media-src data: blob:",
    "worker-src blob:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; "),
};

/** `allow-forms`: without it a form never fires its submit event. The policy keeps it from being sent. */
const SHELL = `<!doctype html>
<meta charset="utf-8">
<style>html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0; background: transparent }</style>
<iframe sandbox="allow-scripts allow-forms"></iframe>
<script>
  const page = document.querySelector("iframe");
  addEventListener("message", (e) => {
    if (e.source === parent) page.contentWindow.postMessage(e.data, "*");
    else if (e.source === page.contentWindow) parent.postMessage(e.data, "*");
  });
  page.src = location.pathname + "/page";
</script>
`;

/** An artifact: writes the document it is given, and reports its size and errors. `document.open` drops listeners: they are set again. */
const ARTIFACT_PAGE = `<!doctype html>
<meta charset="utf-8">
<script>
  // In a block: these names stay free for the page.
  {
    const shell = parent;
    const tell = (message) => shell.postMessage(message, "*");
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) delete window[name];
    window.yume = { send: (text) => tell({ type: "send", text: String(text) }), open: (url) => tell({ type: "open", url: String(url) }) };

    const listen = () => {
      addEventListener("message", (e) => {
        if (e.source === shell && e.data.type === "render" && e.data.done) render(e.data.content);
      });
      addEventListener("error", (e) => tell({ type: "error", message: e.message }));
      addEventListener("unhandledrejection", (e) => tell({ type: "error", message: String(e.reason?.message ?? e.reason) }));
      addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !e.defaultPrevented) tell({ type: "escape" });
      });
      // Followed here, a link would leave an empty frame.
      addEventListener("click", (e) => {
        const href = e.target.closest?.("a[href]")?.getAttribute("href");
        if (!href || href.startsWith("#") || e.defaultPrevented) return;
        e.preventDefault();
        tell({ type: "open", url: href });
      });
    };
    const render = (content) => {
      document.open();
      listen();
      document.write(content);
      document.close();
      new ResizeObserver(() => tell({ type: "size", height: document.documentElement.scrollHeight })).observe(document.documentElement);
    };
    listen();
    tell({ type: "ready" });
  }
</script>
`;

const PAGE: Record<FrameKind, string> = { ui: UI_PAGE, artifact: ARTIFACT_PAGE };

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-dns-prefetch-control": "off",
};

/** Answers `/frame/<kind>` and `/frame/<kind>/page`; false when the path is not one of them. */
export function serveFrame(path: string, res: ServerResponse): boolean {
  const [, kind, page] = /^\/frame\/(\w+)(\/page)?$/.exec(path) ?? [];
  if (!FRAME_KINDS.includes(kind as FrameKind)) return false;
  const policy = page ? PAGE_POLICY[kind as FrameKind] : SHELL_POLICY;
  res.writeHead(200, { ...HEADERS, "content-security-policy": policy }).end(page ? PAGE[kind as FrameKind] : SHELL);
  return true;
}
