import { isTauri } from "./connection.ts";

/**
 * Clipboard through the Tauri plugin in the app (the WebView may refuse the web API),
 * through the browser otherwise.
 */
export async function copyText(text: string): Promise<void> {
  if (isTauri()) {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    return writeText(text);
  }
  await navigator.clipboard.writeText(text);
}

export async function readClipboardText(): Promise<string> {
  if (isTauri()) {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    return readText();
  }
  return navigator.clipboard.readText();
}

export async function copyImage(canvas: HTMLCanvasElement): Promise<void> {
  if (isTauri()) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const [{ Image }, { writeImage }] = await Promise.all([
      import("@tauri-apps/api/image"),
      import("@tauri-apps/plugin-clipboard-manager"),
    ]);
    const img = await Image.new(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height);
    try {
      await writeImage(img);
    } finally {
      await img.close().catch(() => {});
    }
    return;
  }

  if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") {
    throw new Error("Image clipboard unsupported");
  }
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png");
  });
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
