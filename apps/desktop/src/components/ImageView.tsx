import type { ReactNode } from "react";
import { cx } from "@yume/ui";
import { showImage, type ShownImage } from "../state/store.ts";
import { Modal } from "./Modal.tsx";

/** Height the panel takes around the image, and the window around the panel. */
const AROUND_PX = 170;
/** Margins of the panel, on both sides of the image. */
const MARGINS_PX = 56;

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

/** An image at its own size, over the app. A wide one fits in the window, a tall one scrolls. */
export function ImageView({ src, name, width, height }: ShownImage) {
  const fit = height > width ? width : Math.min(width, ((window.innerHeight - AROUND_PX) * width) / height);
  return (
    <Modal title={name} onClose={() => showImage(null)} width={Math.max(fit + MARGINS_PX, 420)}>
      <img src={src} alt={name} className="mx-auto block max-w-full rounded-control" />
    </Modal>
  );
}
