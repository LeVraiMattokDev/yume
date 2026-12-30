import { getT } from "../i18n/index.ts";
import type { OutgoingAttachment } from "../state/store.ts";

export const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;

/** One reader per draft. A second drop joins the first one, including after a view change. */
export class DraftFiles {
  private queue: File[] = [];
  private reader?: FileReader;
  private stopped = false;

  add(files: Iterable<File>) {
    for (const file of files) this.queue.push(file);
  }

  cancel() {
    this.stopped = true;
    this.queue = [];
    this.reader?.abort();
  }

  private read(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      this.reader = reader;
      reader.onerror = reader.onabort = () => reject(reader.error);
      reader.onload = () => {
        const url = String(reader.result);
        resolve(url.slice(url.indexOf(",") + 1));
      };
      reader.readAsDataURL(file);
    });
  }

  async drain(count: () => number, append: (file: OutgoingAttachment) => void, finish: (error: string) => void) {
    const large: string[] = [];
    const unread: string[] = [];
    let full = false;
    for (const file of this.queue) {
      if (file.size > MAX_BYTES) {
        large.push(file.name);
        continue;
      }
      if (count() >= MAX_FILES) {
        full = true;
        continue;
      }
      const dataBase64 = await this.read(file).catch(() => null);
      if (this.stopped) return;
      if (dataBase64 === null) {
        unread.push(file.name);
        continue;
      }
      // Taking a message back from the queue can fill the draft while the reader works.
      if (count() >= MAX_FILES) {
        full = true;
        continue;
      }
      append({
        name: file.name || "image.png",
        mime: file.type || "application/octet-stream",
        size: file.size,
        dataBase64,
        previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined,
      });
    }
    const t = getT().composer;
    finish([
      large.length && t.tooBig(large.join(", ")),
      unread.length && t.readError(unread.join(", ")),
      full && t.maxFiles(MAX_FILES),
    ].filter(Boolean).join(". "));
  }
}
