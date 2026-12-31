import { DESIGN_KINDS, proofOf } from "@yume/protocol";
import type { ComposerDraft } from "../state/store.ts";
import type { ConnectionTarget } from "./daemon-client.ts";

export const STASH_LIMIT = 10;

export interface StashedDraft {
  draft: ComposerDraft;
  /** After a reload only the text and the design can be recovered. */
  missingFiles?: boolean;
}

export interface PromptStash {
  key: string;
  items: readonly StashedDraft[];
}

/** Keep the files and their preview URLs alive when switching computers in this window. */
const inMemory = new Map<string, readonly StashedDraft[]>();

function readItems(key: string): StashedDraft[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(saved)) return [];
    const items: StashedDraft[] = [];
    for (const entry of saved) {
      if (typeof entry?.text !== "string") continue;
      const design = DESIGN_KINDS.find((kind) => kind === entry.design);
      if (!entry.text && !design) continue;
      items.push({ draft: { text: entry.text, design, files: [] }, missingFiles: entry.missingFiles === true });
      if (items.length === STASH_LIMIT) break;
    }
    return items;
  } catch {
    return [];
  }
}

/** A tab's own stack, including when two different computers use the same local address. */
export async function openStash({ url, token }: ConnectionTarget): Promise<PromptStash> {
  const key = `yume.stash.${await proofOf(token, `stash:${url}`)}`;
  return { key, items: inMemory.get(key) ?? readItems(key) };
}

export function saveStash(key: string, items: readonly StashedDraft[]) {
  inMemory.set(key, items);
  // Never write an attachment or its preview. A file alone would leave an empty draft.
  const saved = items.flatMap(({ draft: { text, design, files }, missingFiles }) =>
    text || design ? [{ text, design, missingFiles: missingFiles || files.length > 0 }] : [],
  );
  try {
    if (saved.length) sessionStorage.setItem(key, JSON.stringify(saved));
    else sessionStorage.removeItem(key);
  } catch {
    // The full stack still works in memory when storage is disabled or full.
  }
}
