import { imageType, MAX_IMAGE_BYTES } from "../files.ts";

export const MAX_IMAGES = 8;
export const MAX_ENCODED = 4 * Math.ceil(MAX_IMAGE_BYTES / 3);

type Block = Record<string, unknown>;

/** Shared by extraction and the text formatter so both recognize the same binary payloads. */
export function imageBlock(b: Block) {
  const source = (b.source ?? b.inlineData ?? b.inline_data ?? b) as Block;
  const mime = source.mimeType ?? source.media_type ?? source.mime_type;
  if (b.type === "image" || b.type === "image_url" || b.type === "inputImage" || (typeof mime === "string" && mime.startsWith("image/"))) return { source, mime };
  return undefined;
}

/** Only follow image-bearing protocol fields. Never interpret prose or a shell command as a file request. */
export function imageResult(value: unknown) {
  const lines: string[] = [];
  const found = new Set<string>();
  function visit(item: unknown, depth: number) {
    if (!item || depth > 6) return;
    if (typeof item === "string") {
      if (found.size < MAX_IMAGES && /^data:image\//i.test(item)) found.add(item.length <= MAX_ENCODED + 64 ? item : "");
      return;
    }
    if (Array.isArray(item)) {
      for (const block of item) visit(block, depth + 1);
      return;
    }
    if (typeof item !== "object") return;
    const b = item as Block;
    const block = imageBlock(b);
    if (block) {
      const { source, mime } = block;
      if (found.size >= MAX_IMAGES) return;
      const url = source.url ?? source.uri ?? b.imageUrl ?? (b.image_url as Block)?.url ?? b.image_url ?? source.path;
      const data = source.data ?? source.blob;
      if (typeof data === "string" && typeof mime === "string") {
        found.add(data.length <= MAX_ENCODED && mime.length < 40 ? `data:${mime};base64,${data}` : "");
      } else if (typeof url === "string") found.add(url.length <= MAX_ENCODED + 64 ? url : "");
      else found.add("");
      return;
    }
    if (typeof b.text === "string" && b.text) lines.push(b.text);
    for (const key of ["content", "parts", "resource", "output", "images", "image", "result"]) visit(b[key], depth + 1);
  }
  visit(value, 0);
  return found.size ? { imageSources: [...found], output: lines.join("\n") } : undefined;
}

/** Some agents only report the arguments of a read. Prefer actual image blocks when available. */
export function readImages(input: unknown, locations?: unknown): string[] | undefined {
  const args = (input ?? {}) as Block;
  const paths = ["path", "file_path", "filePath", "Path", "absolute_path", "AbsolutePath", "TargetFile", "target_file", "image_path", "url"].map((key) => args[key]);
  if (Array.isArray(args.paths)) paths.push(...args.paths.slice(0, MAX_IMAGES));
  if (Array.isArray(locations)) paths.push(...locations.slice(0, MAX_IMAGES).map((l) => l?.path));
  const images = paths.filter((p): p is string => typeof p === "string" && !!imageType(p.split(/[?#]/, 1)[0]!));
  return images.length ? [...new Set(images)].slice(0, MAX_IMAGES) : undefined;
}

/** Codex Run can carry structured image blocks or file actions. Never scrape paths from shell text. */
export function commandImages(item: Block) {
  const output = item.aggregatedOutput ?? item.aggregated_output;
  const text = typeof output === "string" && !/^\s*data:image\//i.test(output) ? output : undefined;
  const value = typeof output === "string" ? output.trim() : output;
  const blocks = imageResult([item.contentItems, item.content_items, item.content, item.result, item.images, item.output, value]);
  const actions = item.commandActions ?? item.command_actions;
  const paths = Array.isArray(actions)
    ? readImages({}, actions.filter((a) => a?.type === "read" || a?.type === "write"))
    : undefined;
  const sources = new Set([...(blocks?.imageSources ?? []), ...(paths ?? [])]);
  return {
    imageSources: sources.size ? [...sources].slice(0, MAX_IMAGES) : undefined,
    output: text ?? blocks?.output,
  };
}
