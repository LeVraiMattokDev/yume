import type { ReactNode } from "react";
import { cx } from "@yume/ui";
import { showImage } from "../state/store.ts";

/** Preview of an image (the `img` it holds): a click opens it in full. */
export function ImageButton({ name, title, className, children }: { name: string; title?: string; className?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      // The mouse leaves the focus where it was: in the message box, most often.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        const { src, naturalWidth: width, naturalHeight: height } = e.currentTarget.querySelector("img")!;
        showImage({ src, name, width, height });
      }}
      aria-label={name}
      title={title}
      className={cx("block cursor-zoom-in", className)}
    >
      {children}
    </button>
  );
}
