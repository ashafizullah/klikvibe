// Files shown as a preview instead of text. The extensions match what the
// Rust side serves over media:// (src-tauri/src/media.rs).
import { convertFileSrc } from "@tauri-apps/api/core";

export type MediaKind = "image" | "video" | "audio" | "pdf";

const KINDS: Record<string, MediaKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", avif: "image", bmp: "image", ico: "image", svg: "image",
  mp4: "video", m4v: "video", webm: "video", mov: "video", ogv: "video",
  mp3: "audio", wav: "audio", ogg: "audio", oga: "audio", m4a: "audio", aac: "audio", flac: "audio",
  pdf: "pdf",
};

export function mediaKind(path: string): MediaKind | null {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? null : (KINDS[path.slice(dot + 1).toLowerCase()] ?? null);
}

/** The media type of a file's bytes, for one shown from Git (src-tauri/src/media.rs has the full list). */
export function mimeOf(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return MIMES[ext] ?? "";
}
const MIMES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac",
  pdf: "application/pdf",
};

/** Text files that also have a preview; they open as a preview with a way to the source. */
export const hasSource = (path: string) => path.toLowerCase().endsWith(".svg");

/** The URL the window loads the file from; `revision` changes when the file does. */
export const mediaUrl = (path: string, revision: number) => `${convertFileSrc(path, "media")}?v=${revision}`;
