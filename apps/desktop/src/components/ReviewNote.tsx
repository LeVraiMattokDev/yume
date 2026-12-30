import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { MAX_MESSAGE, type Thread } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { hasMod, kbd } from "../lib/kbd.ts";
import { appendReview, diffLines, fileLines, reviewLocation, type ReviewTarget } from "../lib/review.ts";
import { FOCUS_COMPOSER_EVENT, isComposing } from "../lib/shortcuts.ts";
import { getState, setComposerDraft, useApp } from "../state/store.ts";
import { revealConversation } from "./Conversation.tsx";
import { IconMessage } from "./icons.tsx";
import { Modal } from "./Modal.tsx";
import { Tooltip } from "./Tooltip.tsx";

const ReviewContext = createContext<((place: ReviewTarget) => void) | null>(null);
export const useReview = () => useContext(ReviewContext);

/** Keep the note and its location intact even if a refresh replaces the diff below it. */
export function ReviewNotes({ thread, children }: { thread: Thread; children: ReactNode }) {
  const [note, setNote] = useState<{ threadId: string; target: ReviewTarget }>();
  const open = useCallback((target: ReviewTarget) => setNote({ threadId: thread.id, target }), [thread.id]);
  return (
    <ReviewContext.Provider value={thread.archivedAt ? null : open}>
      {children}
      {!thread.archivedAt && note?.threadId === thread.id && createPortal(
        <NoteEditor threadId={thread.id} target={note.target} onClose={() => setNote(undefined)} />,
        document.body,
      )}
    </ReviewContext.Provider>
  );
}

function NoteEditor({ threadId, target, onClose }: { threadId: string; target: ReviewTarget; onClose: () => void }) {
  const t = useT();
  const [note, setNote] = useState("");
  const draft = useApp((s) => s.drafts[threadId]?.text ?? "");
  const sending = useApp((s) => Boolean(s.sending[threadId]));
  const version = target.lines?.before ? t.git.before : target.committed && !target.commit ? t.git.inCommits : "";
  const text = appendReview(draft, target, note, version);
  const tooLong = text.length > MAX_MESSAGE;
  const add = () => {
    const state = getState();
    if (state.activeThreadId !== threadId || state.sending[threadId] || tooLong) return;
    // Keep the user's existing text, files and design. A review is never a send action.
    flushSync(() => {
      setComposerDraft(threadId, { text });
      onClose();
    });
    revealConversation();
    window.dispatchEvent(new CustomEvent(FOCUS_COMPOSER_EVENT));
    const input = document.querySelector<HTMLTextAreaElement>("main [data-composer]");
    if (input) {
      input.setSelectionRange(text.length, text.length);
      input.scrollTop = input.scrollHeight;
    }
  };
  return (
    <Modal title={t.git.comment} onClose={onClose} dirty={Boolean(note.trim())} width={532}>
      <form data-review-note="" className="space-y-3" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <div className="overflow-hidden rounded-control bg-cloud-line/55">
          <div className="flex items-start gap-2 px-3 py-2 text-xs">
            <code className="min-w-0 flex-1 text-sky-ink [overflow-wrap:anywhere]">{reviewLocation(target)}</code>
            {version && <span className="text-ink-soft">{version}</span>}
          </div>
          {target.lines?.excerpt && (
            <pre className="yume-scroll-sky max-h-[20dvh] overflow-auto bg-night px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-night-ink [overflow-wrap:anywhere]">
              {target.lines.excerpt.slice(0, 2000)}{target.lines.excerpt.length > 2000 && "…"}
            </pre>
          )}
        </div>
        <textarea
          data-autofocus rows={3} value={note} aria-label={t.git.comment} placeholder={t.git.notePlaceholder}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !hasMod(e) || isComposing(e.nativeEvent)) return;
            e.preventDefault();
            add();
          }}
          className="yume-scroll block max-h-[35dvh] min-h-20 w-full resize-y rounded-control border border-cloud-shade bg-cloud-warm px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-sky focus:ring-2 focus:ring-sky/15"
        />
        {tooLong && <p role="alert" className="text-xs text-ember-ink">{t.composer.tooLong}</p>}
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-ink-mute">{t.git.draftHint}</span>
          <button type="submit" disabled={sending || tooLong} title={kbd("Mod+Enter")}
            className="yume-press shrink-0 rounded-chip bg-sky px-3.5 py-2 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] hover:brightness-105 disabled:opacity-60">
            {t.git.addToDraft}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Read the selection before opening the dialog moves focus. Ignore text selected in another pane. */
export function reviewSelection(box: HTMLElement | null) {
  const selection = window.getSelection();
  if (!box || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!box.contains(range.commonAncestorContainer)) return;
  const code = box.querySelector<HTMLElement>("[data-review-source]");
  if (code && code.contains(range.commonAncestorContainer)) {
    const prefix = range.cloneRange();
    prefix.selectNodeContents(code);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    return fileLines(code.textContent, start, start + range.toString().length);
  }
  const lines = [...box.querySelectorAll<HTMLElement>("[data-review-code]")].filter((el) => range.intersectsNode(el));
  return diffLines(lines.map((el) => ({
    old: el.dataset.old ? Number(el.dataset.old) : undefined,
    new: el.dataset.new ? Number(el.dataset.new) : undefined,
    text: el.textContent,
  })));
}

export function ReviewButton({ target }: { target: () => ReviewTarget }) {
  const t = useT();
  const open = useReview();
  if (!open) return null;
  return (
    <Tooltip label={t.git.commentHint}>
      <button
        type="button" aria-label={t.git.comment} data-add-comment
        className="grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink"
        onMouseDown={(e) => e.preventDefault()} onClick={() => open(target())}
      >
        <IconMessage width={16} height={16} />
      </button>
    </Tooltip>
  );
}
