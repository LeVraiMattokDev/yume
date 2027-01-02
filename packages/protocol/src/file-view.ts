const media = {
  image: {
    png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp", avif: "avif",
    bmp: "bmp", ico: "x-icon", svg: "svg+xml", apng: "apng", tif: "tiff", tiff: "tiff",
  },
  video: {
    mp4: "mp4", webm: "webm", mov: "quicktime", m4v: "mp4", ogv: "ogg", mkv: "x-matroska",
    avi: "x-msvideo", mpeg: "mpeg", mpg: "mpeg", "3gp": "3gpp",
  },
  audio: {
    mp3: "mpeg", wav: "wav", ogg: "ogg", oga: "ogg", m4a: "mp4", flac: "flac",
    aac: "aac", opus: "ogg", weba: "webm", aiff: "aiff",
  },
};

export type StreamKind = keyof typeof media | "pdf";
export type FileView = { path: string; size: number; canOpen: boolean } & (
  | { kind: StreamKind; ticket: string }
  | { kind: "image"; dataUrl: string }
  | { kind: "text"; content: string; truncated: boolean }
  | { kind: "binary" }
);

/** Unknown extensions need a content check before being treated as text. */
export function fileType(path: string) {
  const ext = /\.([^.\\/]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  for (const kind of ["image", "video", "audio"] as const) {
    const types: Record<string, string> = media[kind];
    if (Object.hasOwn(types, ext)) return { kind, mime: kind + "/" + types[ext] };
  }
  if (ext === "pdf") return { kind: "pdf", mime: "application/pdf" } as const;
  if (/^(zip|tar|gz|tgz|bz2|xz|zst|7z|rar|dmg|bin|iso|exe|msi|wasm|jar|apk)$/.test(ext))
    return { kind: "binary", mime: "application/octet-stream" } as const;
  return null;
}
