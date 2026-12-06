/**
 * Attachment render classification — shared by the composer, bubbles and the file
 * thumbnail strip. Not chat-specific: any user-facing attachment list needs the
 * same "inline thumbnail vs filename chip" decision.
 */

// Raster formats safe to render inline via <img src=blob>. SVG is intentionally
// excluded (shown as a file chip) — it is a document, not just a bitmap.
const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "avif",
]);

/** Whether a filename looks like an inline-renderable image (by extension). */
export function isImageAttachment(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return false;
  return IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * Pasted / attached image files are thumbs, not filename chips.
 * Directories, conversation cites, and prompt documents stay chips.
 */
export function isVisualImageAttachment(att: {
  name: string;
  kind?: string | null;
}): boolean {
  if (att.kind && att.kind !== "file") return false;
  return isImageAttachment(att.name);
}
