import type { Id } from "./entities.ts";

/** Decides how an artifact is shown: `html` and `svg` run in the sandboxed frame, the others are text. */
export const ARTIFACT_KINDS = ["html", "svg", "markdown", "code"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/** What an artifact was started from. `design`: the agent follows Yume's design guide. */
export const ARTIFACT_TEMPLATES = ["design"] as const;
export type ArtifactTemplate = (typeof ARTIFACT_TEMPLATES)[number];

/** What the user wants designed. `any`: the agent finds the form that suits the request. */
export const DESIGN_KINDS = ["any", "page", "app", "dashboard", "poster"] as const;
export type DesignKind = (typeof DESIGN_KINDS)[number];

export const ARTIFACT_TITLE_MAX = 120;
/** Longest content of one version, in characters. */
export const ARTIFACT_MAX = 1_000_000;

/** Names of the calls that make an artifact in the tool parts of a reply, whatever the agent calls its tools. */
export const ARTIFACT_WRITES = { create: "mcp__yume__create_artifact", update: "mcp__yume__update_artifact" } as const;

/** A page, a drawing or a document an agent made next to the conversation, and keeps improving. */
export interface Artifact {
  id: Id;
  threadId: Id;
  title: string;
  kind: ArtifactKind;
  /** Language of a `code` artifact ("ts"). */
  language: string | null;
  template: ArtifactTemplate | null;
  /** Number of the latest version, from 1. */
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface ArtifactVersionInfo {
  version: number;
  /** What changed, in the agent's words. */
  note: string | null;
  createdAt: number;
}

export interface ArtifactVersion extends ArtifactVersionInfo {
  artifactId: Id;
  content: string;
}
