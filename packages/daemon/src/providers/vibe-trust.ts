import { readFile } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import type { AcpConnection, AcpSession } from "./acp-agent.ts";
import type { TurnContext } from "./types.ts";

interface WorkspaceTrust {
  status: string;
  /** Absent when the folder holds nothing Vibe would leave out. */
  details: { detectedFiles: string[]; repoDetectedFiles: string[]; availableDecisions: string[]; settingsPath: string } | null;
}

/**
 * Vibe leaves out the AGENTS.md and the .vibe of a folder until the user trusts it, and asks in its own
 * interface only. To it, every worktree of a trusted project is another folder, never seen.
 * Full access trusts it as the user would; the other modes ask, once per session. Nothing is done
 * for a folder the user refused to trust, nor for a Baku, whose folder holds what it wrote itself.
 */
export async function trustFolder(conn: AcpConnection, session: AcpSession, ctx: TurnContext): Promise<void> {
  const { status, details } = (session._meta as { workspace_trust?: WorkspaceTrust } | undefined)?.workspace_trust ?? {};
  if (status !== "untrusted" || !details || ctx.confined) return;
  const project = ctx.projectDir ?? ctx.cwd;
  if (await isRefused(details.settingsPath, [ctx.cwd, project])) return;
  // Files above the folder, in the same repository, only count once the whole of it is trusted.
  const decision = details.repoDetectedFiles.length && details.availableDecisions.includes("trust_repo") ? "trust_repo" : "trust_cwd";
  const sure = ctx.mode === "full-access" || (project !== ctx.cwd && (await isTrusted(conn, project)));
  if (!sure) {
    const files = [...new Set([...details.detectedFiles, ...details.repoDetectedFiles])];
    const what = decision === "trust_repo" ? "repository" : "folder";
    if ((await ctx.requestApproval({ toolName: "vibe:trust", title: `Trust this ${what} · ${files.join(", ")}` })) !== "allow") return;
  }
  await conn.request("_trust/decision", { sessionId: session.sessionId, decision });
}

async function isTrusted(conn: AcpConnection, cwd: string): Promise<boolean> {
  return (await conn.request("_trust/status", { cwd })).trust_status === "trusted";
}

/** Whether the user told Vibe itself not to trust one of these folders, or one that holds it. */
async function isRefused(settingsPath: string, folders: string[]): Promise<boolean> {
  const settings = await readFile(settingsPath, "utf8").catch(() => "");
  const list = settings.split(/^untrusted\s*=/m)[1]?.split(/^\w+\s*=/m)[0] ?? "";
  const refused = [...list.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)].map(([s]) => (s.startsWith("'") ? s.slice(1, -1) : (JSON.parse(s) as string)));
  return folders.some((folder) => refused.some((entry) => holds(entry, folder)));
}

function holds(parent: string, path: string): boolean {
  const inner = relative(parent, path);
  return inner.split(/[\\/]/)[0] !== ".." && !isAbsolute(inner);
}
