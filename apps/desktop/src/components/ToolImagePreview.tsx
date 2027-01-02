import { useEffect, useState } from "react";
import type { ToolImage } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { openExternal } from "../lib/open-external.ts";
import { call } from "../state/store.ts";
import { ImageButton } from "./ImageView.tsx";

export function ToolImagePreview({ threadId, image }: { threadId: string; image: ToolImage }) {
  const t = useT();
  const [src, setSrc] = useState<string | null>();
  const path = "path" in image ? image.path : undefined;
  useEffect(() => {
    if (!path) return;
    let live = true;
    const read = image.kind === "attachment" ? call("attachments.read", { threadId, file: path }) : call("files.read", { threadId, path });
    read.then(
      (file) => live && setSrc(file.kind === "image" && file.dataUrl?.startsWith("data:image/") ? file.dataUrl : null),
      () => live && setSrc(null),
    );
    return () => {
      live = false;
    };
  }, [threadId, image.kind, path]);

  if (image.kind === "remote" && /^https?:\/\//i.test(image.url))
    return (
      <button type="button" title={image.url} className="max-w-full truncate text-sm text-ink-soft underline" onClick={() => void openExternal(image.url).catch(() => {})}>
        {t.message.openRemoteImage} · {image.url}
      </button>
    );
  if (!path || src === null)
    return <span className="rounded-control bg-cloud-warm px-3 py-2 text-sm text-ink-mute">{t.message.imageUnavailable}</span>;
  if (!src) return <span className="h-24 w-32 rounded-control bg-cloud-warm" aria-busy />;
  const name = path.split("/").at(-1)!;
  return (
    <ImageButton name={name} title={name} className="max-w-full rounded-control">
      <img src={src} alt={name} decoding="async" onError={() => setSrc(null)} className="max-h-36 max-w-full rounded-control object-contain" />
    </ImageButton>
  );
}
