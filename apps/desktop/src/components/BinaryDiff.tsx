import { useEffect, useState } from "react";
import type { GitDiff } from "@yume/protocol";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";

/** A binary file has no line to show, but an image has a before and an after. `read` brings the diff with them. */
export function BinaryDiff({ diff, read, className }: { diff: string; read: () => Promise<GitDiff>; className?: string }) {
  const t = useT();
  const [images, setImages] = useState<GitDiff["images"]>();
  // The diff names both versions by their hash: it is read again and again, they are not.
  useEffect(() => {
    let live = true;
    read().then(
      (r) => live && setImages(r.images ?? {}),
      () => live && setImages({}),
    );
    return () => {
      live = false;
    };
  }, [diff]);

  if (!images) return null;
  const { before, after } = images;
  if (!before && !after) return <p className={cx("text-ink-mute", className)}>{t.git.binary}</p>;
  const alone = /^(new|deleted) file mode/m.test(diff);
  return (
    <div className="yume-tool-in @container min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-3">
      <div className="flex min-h-full flex-col gap-3 @lg:flex-row">
        {before && <Version src={before} label={alone ? null : t.git.before} />}
        {after && <Version src={after} label={alone ? null : t.git.after} />}
      </div>
    </div>
  );
}

function Version({ src, label }: { src: string; label: string | null }) {
  return (
    <figure className="flex min-h-40 min-w-0 flex-1 flex-col gap-1">
      {label && <figcaption className="px-1 text-2xs text-ink-mute">{label}</figcaption>}
      <div className="yume-checker relative flex-1 rounded-control">
        <img src={src} alt={label ?? ""} className="absolute inset-0 size-full object-scale-down p-3" />
      </div>
    </figure>
  );
}
