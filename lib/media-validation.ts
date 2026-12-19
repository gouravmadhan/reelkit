import { createHash } from "node:crypto";
import type { StoredMediaType } from "@/lib/media-types";

const ALLOWED_MEDIA_HOSTS = [
  "cdninstagram.com",
  "instagram.com",
  "fbcdn.net",
  "fbsbx.com",
  "cf-st.sc-cdn.net",
  "bolt-gcdn.sc-cdn.net",
];
const SNAPCHAT_MEDIA_HOSTS = new Set(["cf-st.sc-cdn.net", "bolt-gcdn.sc-cdn.net"]);

const DEFAULT_MAX_MB = 500;

export function getMaxUploadSizeBytes(): number {
  const parsed = Number.parseInt(process.env.R2_MAX_FILE_SIZE_MB || "", 10);
  const mb = Number.isFinite(parsed) && parsed > 0 && parsed <= 2048 ? parsed : DEFAULT_MAX_MB;
  return mb * 1024 * 1024;
}

export function isAllowedMediaHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_MEDIA_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

export function isSnapchatMediaHost(hostname: string): boolean {
  return SNAPCHAT_MEDIA_HOSTS.has(hostname.toLowerCase());
}

export function validateMediaUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "https:" || !isAllowedMediaHost(parsed.hostname)) {
    throw new Error("Unsupported or disallowed media source host.");
  }
  return parsed;
}

export function validateOptionalInstagramSourceUrl(rawUrl?: string): string | null {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || (host !== "instagram.com" && host !== "www.instagram.com")) {
    return null;
  }
  return parsed.toString();
}

export function validateOptionalMediaSourceUrl(
  rawUrl: string | undefined,
  platform: "instagram" | "snapchat" | null
): string | null {
  if (!rawUrl || !rawUrl.trim() || !platform) return null;
  if (platform === "instagram") return validateOptionalInstagramSourceUrl(rawUrl);

  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname.toLowerCase() === "snapchat.com" ||
        parsed.hostname.toLowerCase() === "www.snapchat.com") &&
      /^\/@[\w.-]+\/?$/.test(parsed.pathname)
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Produces a deterministic deduplication key for an extracted media asset.
 * Strips volatile CDN edge hostnames and auth tokens (`oh`, `oe`, `_nc_*`) while
 * keeping the asset path and optional crop/format descriptor (`stp`) plus mediaType.
 */
export function buildCanonicalKey(mediaUrl: string, mediaType: StoredMediaType): string {
  let normalized = mediaUrl.trim();
  try {
    const parsed = new URL(normalized);
    const stp = parsed.searchParams.get("stp");
    normalized = `${parsed.pathname}${stp ? `?stp=${stp}` : ""}`;
  } catch {
    // Fall back to raw string if URL parsing fails.
  }
  return createHash("sha256").update(`${mediaType}:${normalized}`).digest("hex");
}

const at = (bytes: Uint8Array, offset: number, text: string) =>
  bytes.length >= offset + text.length &&
  [...text].every((ch, idx) => bytes[offset + idx] === ch.charCodeAt(0));

export function sniffMediaHeader(
  bytes: Uint8Array
): { mime: string; ext: string; kind: "image" | "video" } | null {
  if (bytes.length < 4) return null;

  // MP4 / MOV ISO Base Media File Format (ftyp box at offset 4)
  if (bytes.length > 11 && at(bytes, 4, "ftyp")) {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    if (brand === "qt  ") return { mime: "video/quicktime", ext: "mov", kind: "video" };
    if (brand === "avif" || brand === "avis") {
      return { mime: "image/avif", ext: "avif", kind: "image" };
    }
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) {
      return { mime: "image/heic", ext: "heic", kind: "image" };
    }
    if (brand === "mif1" || brand === "msf1") {
      return { mime: "image/heif", ext: "heif", kind: "image" };
    }
    return { mime: "video/mp4", ext: "mp4", kind: "video" };
  }

  // AVI
  if (bytes.length > 11 && at(bytes, 0, "RIFF") && at(bytes, 8, "AVI ")) {
    return { mime: "video/x-msvideo", ext: "avi", kind: "video" };
  }

  // WebM / Matroska EBML header
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { mime: "video/webm", ext: "webm", kind: "video" };
  }

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg", kind: "image" };
  }

  // PNG
  if (bytes[0] === 0x89 && at(bytes, 1, "PNG")) {
    return { mime: "image/png", ext: "png", kind: "image" };
  }

  // WEBP
  if (bytes.length > 11 && at(bytes, 0, "RIFF") && at(bytes, 8, "WEBP")) {
    return { mime: "image/webp", ext: "webp", kind: "image" };
  }

  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { mime: "image/bmp", ext: "bmp", kind: "image" };
  }

  // TIFF
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return { mime: "image/tiff", ext: "tif", kind: "image" };
  }

  // GIF
  if (bytes.length >= 6 && (at(bytes, 0, "GIF87a") || at(bytes, 0, "GIF89a"))) {
    return { mime: "image/gif", ext: "gif", kind: "image" };
  }

  return null;
}

export function getExtensionFromMimeOrUrl(
  contentType: string,
  url: string,
  mediaType: StoredMediaType
): string {
  const type = contentType.toLowerCase();
  if (type.includes("video/mp4")) return "mp4";
  if (type.includes("video/webm")) return "webm";
  if (type.includes("video/quicktime")) return "mov";
  if (type.includes("video/x-msvideo")) return "avi";
  if (type.includes("image/jpeg") || type.includes("image/jpg")) return "jpg";
  if (type.includes("image/png")) return "png";
  if (type.includes("image/webp")) return "webp";
  if (type.includes("image/gif")) return "gif";
  if (type.includes("image/avif")) return "avif";
  if (type.includes("image/heic")) return "heic";
  if (type.includes("image/heif")) return "heif";
  if (type.includes("image/bmp")) return "bmp";
  if (type.includes("image/tiff")) return "tif";

  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([a-zA-Z0-9]{2,5})$/);
    if (match?.[1]) return match[1].toLowerCase();
  } catch {
    // Ignore URL parse issues.
  }

  return mediaType === "video" ? "mp4" : "jpg";
}

export function sanitizeFilename(rawName: string | undefined, ext: string, fallbackStem: string): string {
  const cleanedBase = (rawName || fallbackStem)
    .replace(/\.[A-Za-z0-9]{2,5}$/, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 80);

  const safeBase = cleanedBase || fallbackStem;
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  return `${safeBase}.${safeExt}`;
}

export function isContentTypeCompatible(contentType: string, mediaType: StoredMediaType): boolean {
  const lower = contentType.toLowerCase().split(";")[0].trim();
  if (!lower || lower === "application/octet-stream" || lower === "binary/octet-stream") {
    return true; // Will rely on magic-byte header verification.
  }
  if (mediaType === "video") return lower.startsWith("video/");
  return lower.startsWith("image/");
}
