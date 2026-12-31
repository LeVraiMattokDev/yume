export interface Picture {
  uri: string;
  name: string;
  mime: string;
  dataBase64: string;
}

export interface Content {
  text: string;
  pictures: Picture[];
}

/** Not all of the original content may still be available after a restart. */
export interface Receipt extends Partial<Content> {
  requestId: string;
}

/** A message being written, kept while other screens are open. */
export interface Draft extends Content {
  sending?: boolean;
  /** While sending, the editor already holds the follow-up. */
  pending?: Content;
  /** An idempotent send still awaiting confirmation. */
  receipt?: Receipt;
  error?: string | { kind: "storage" };
}

export const NEW_DRAFT = "new";
export const NO_DRAFT: Draft = { text: "", pictures: [] };
export const combinedText = (first: string | undefined, rest: string) => [first, rest].filter(Boolean).join("\n\n");

/** Delivery mode can change just because the original message started a turn. */
export function sameContent(draft: Content, receipt: Receipt) {
  return draft.text === receipt.text && draft.pictures.length === receipt.pictures?.length && draft.pictures.every((picture, i) => {
    const sent = receipt.pictures![i]!;
    return picture.name === sent.name && picture.mime === sent.mime && picture.dataBase64 === sent.dataBase64;
  });
}

/** Only strip the exact text that came back before a follow-up. A rewrite belongs to the user. */
function originalLength(text: string, sent?: string) {
  return sent && (text === sent || text.startsWith(sent + "\n\n")) ? sent.length : undefined;
}

export function confirmedDraft(current: Draft, receipt: Receipt): Draft {
  const length = originalLength(current.text, receipt.text);
  const pictures = [...current.pictures];
  for (const original of receipt.pictures ?? []) {
    const at = pictures.indexOf(original);
    if (at >= 0) pictures.splice(at, 1);
  }
  return {
    text: length ? current.text.slice(length + 2) : current.text,
    pictures, sending: false, receipt: undefined, error: undefined,
  };
}

/** Keep plain drafts as strings. Never store images, filenames, errors or a second copy of deleted text. */
export function savedDraft(key: string, draft: Draft) {
  const text = combinedText(draft.pending?.text, draft.text);
  const { receipt } = draft;
  // A photo-only request also gets a marker while in flight. Its image never goes to disk.
  if (!receipt || key === NEW_DRAFT || (!text && !draft.pending)) return text;
  return {
    text, requestId: receipt.requestId, originalLength: originalLength(text, receipt.text),
    hadPictures: receipt.pictures?.length !== 0,
  };
}

export function readDraft(key: string, raw: unknown): Draft | undefined {
  if (typeof raw === "string" && raw) return { text: raw, pictures: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const { text, requestId, originalLength: length, hadPictures } = raw as Record<string, unknown>;
  if (typeof text !== "string" || !text) return;
  if (key === NEW_DRAFT || typeof requestId !== "string" || !/^[a-f0-9]{32}$/.test(requestId)) return { text, pictures: [] };
  const sent = typeof length === "number" && Number.isInteger(length) && length > 0 && length <= text.length
    ? text.slice(0, length) : undefined;
  return { text, pictures: [], receipt: { requestId, text: sent, pictures: hadPictures === false ? [] : undefined } };
}
