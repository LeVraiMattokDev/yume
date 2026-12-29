import { useEffect, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { IconCheck, IconCopy } from "./icons.tsx";

/** Small icon button that copies a text and shows a check for a moment. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      onClick={() => void copyText(text).then(() => setDone(true), () => {})}
      aria-label={done ? t.common.copied : label}
      title={done ? t.common.copied : label}
      className={cx("yume-press grid size-7 place-items-center rounded-chip text-ink-mute transition-[opacity,color,background-color] hover:bg-cloud-line hover:text-ink", className)}
    >
      <span className="yume-swap grid place-items-center" aria-hidden>
        <IconCopy width={15} height={15} data-hidden={done || undefined} />
        <IconCheck width={15} height={15} data-hidden={!done || undefined} className="text-leaf-ink" />
      </span>
    </button>
  );
}
