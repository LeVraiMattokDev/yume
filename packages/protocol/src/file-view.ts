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

/** Decode the path after taking off the link's line or fragment, so a literal %23L7 stays in the filename. */
export function fileLink(href: string): { path: string; line?: number } | null {
  href = href.replace(/^workspace:\/{1,3}/i, "");
  const hash = href.indexOf("#");
  const at = hash < 0 ? /:(\d+)(?::\d+)?$/.exec(href) : /^#L?(\d+)(?:-L?\d+)?$/i.exec(href.slice(hash));
  let name = href.slice(0, hash < 0 ? at?.index : hash);
  if (/^file:\/\//i.test(name)) {
    name = name.slice(7).replace(/^localhost(?=\/)/i, "");
    if (!/^(?:\/|[a-z]:[\\/])/i.test(name)) return null;
  }
  try {
    name = decodeURIComponent(name);
  } catch {
    // A "%" in the name of a file.
  }
  if (!name || name.startsWith("//") || name.endsWith("/") || name.includes("\0") || name.split(/[/\\]/).includes("..")) return null;
  if (/^[a-z][a-z0-9+.\-]*:/i.test(name) && !/^[a-z]:[/\\]/i.test(name)) return null;
  const line = Number(at?.[1]);
  return { path: name, line: Number.isSafeInteger(line) && line > 0 ? line : undefined };
}
