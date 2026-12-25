import type { EditorId } from "@yume/protocol";
import type { Messages } from "../i18n/index.ts";

export const EDITORS: Record<EditorId, string> = { code: "VS Code", cursor: "Cursor", windsurf: "Windsurf" };

/** Each system has its own name for its file manager. */
export const revealLabel = (platform: string | undefined, t: Messages) => t.thread.reveal[platform === "win32" || platform === "darwin" ? platform : "linux"];
