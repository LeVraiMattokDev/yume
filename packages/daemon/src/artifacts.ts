import { and, asc, desc, eq } from "drizzle-orm";
import { ARTIFACT_MAX, type Artifact, type ArtifactKind, type ArtifactTemplate, type ArtifactVersion, type ArtifactVersionInfo } from "@yume/protocol";
import type { Db } from "./db/index.ts";
import { artifacts, artifactVersions } from "./db/schema.ts";
import { RpcError } from "./errors.ts";
import { newId } from "./store.ts";
import type { EventBus, TurnRunner } from "./turns.ts";

export interface NewArtifact {
  title: string;
  kind: ArtifactKind;
  content: string;
  language?: string | null;
  template?: ArtifactTemplate | null;
}

/**
 * Pages, drawings and documents agents make next to the conversation. Every version is kept, and the
 * reply that made one shows it as a card. They belong to a thread and are deleted with it.
 */
export class ArtifactService {
  constructor(private readonly deps: { db: Db; turns: TurnRunner; bus: EventBus }) {}

  list(threadId?: string): Artifact[] {
    const own = threadId ? eq(artifacts.threadId, threadId) : undefined;
    return this.deps.db.select().from(artifacts).where(own).orderBy(desc(artifacts.updatedAt)).all();
  }

  get(id: string): Artifact {
    const artifact = this.deps.db.select().from(artifacts).where(eq(artifacts.id, id)).get();
    if (!artifact) throw new RpcError("not_found", "Artifact not found");
    return artifact;
  }

  read(id: string, version = this.get(id).version): ArtifactVersion {
    const one = and(eq(artifactVersions.artifactId, id), eq(artifactVersions.version, version));
    const row = this.deps.db.select().from(artifactVersions).where(one).get();
    if (!row) throw new RpcError("not_found", "Version not found");
    return row;
  }

  versions(id: string): ArtifactVersionInfo[] {
    const { version, note, createdAt } = artifactVersions;
    return this.deps.db.select({ version, note, createdAt }).from(artifactVersions).where(eq(artifactVersions.artifactId, id)).orderBy(asc(version)).all();
  }

  /** Made by the thread's agent, during its turn. */
  create(threadId: string, input: NewArtifact): Artifact {
    checkContent(input.content);
    const now = Date.now();
    const { title, kind, content, language = null, template = null } = input;
    const artifact: Artifact = { id: newId("art"), threadId, title, kind, language, template, version: 1, createdAt: now, updatedAt: now };
    this.deps.db.transaction((tx) => {
      tx.insert(artifacts).values(artifact).run();
      tx.insert(artifactVersions).values({ artifactId: artifact.id, version: 1, content, note: null, createdAt: now }).run();
    });
    this.show(artifact);
    return artifact;
  }

  /** A new version, by the thread's agent during its turn. */
  update(id: string, input: { content: string; title?: string; note?: string }): Artifact {
    const artifact = this.addVersion(id, input);
    this.show(artifact);
    return artifact;
  }

  restore(id: string, version: number): Artifact {
    const artifact = this.addVersion(id, { content: this.read(id, version).content });
    this.publish(artifact);
    return artifact;
  }

  rename(id: string, title: string): Artifact {
    this.get(id);
    this.deps.db.update(artifacts).set({ title }).where(eq(artifacts.id, id)).run();
    const artifact = this.get(id);
    this.publish(artifact);
    return artifact;
  }

  delete(id: string) {
    const { threadId } = this.get(id);
    this.deps.db.delete(artifacts).where(eq(artifacts.id, id)).run();
    this.deps.bus.publish({ type: "artifact.deleted", artifactId: id, threadId });
  }

  private addVersion(id: string, { content, title, note = null }: { content: string; title?: string; note?: string | null }): Artifact {
    checkContent(content);
    const now = Date.now();
    const version = this.get(id).version + 1;
    this.deps.db.transaction((tx) => {
      tx.insert(artifactVersions).values({ artifactId: id, version, content, note, createdAt: now }).run();
      tx.update(artifacts).set({ version, updatedAt: now, ...(title ? { title } : {}) }).where(eq(artifacts.id, id)).run();
    });
    return this.get(id);
  }

  /** Publishes it, and puts its card in the reply being written. */
  private show(artifact: Artifact) {
    this.publish(artifact);
    const { id, version, title, kind } = artifact;
    this.deps.turns.showArtifact(artifact.threadId, { kind: "artifact", artifactId: id, version, title, artifactKind: kind });
  }

  private publish(artifact: Artifact) {
    this.deps.bus.publish({ type: "artifact.updated", artifact });
  }
}

function checkContent(content: string) {
  if (!content.trim()) throw new RpcError("bad_request", "Empty artifact");
  if (content.length > ARTIFACT_MAX) throw new RpcError("bad_request", `Artifact too long: ${content.length} characters, ${ARTIFACT_MAX} at most`);
}
