export type StoredMediaType = "image" | "video" | "thumbnail";
export type MediaSourcePlatform = "instagram" | "snapchat";
export type MediaContentCategory =
  | "posts"
  | "current-stories"
  | "stories"
  | "spotlight"
  | "other";

export interface StoredMediaRecord {
  id: string;
  canonicalKey: string;
  r2Key: string;
  r2Url: string;
  mediaType: StoredMediaType;
  originalFilename: string;
  format: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: string;
  postCode: string | null;
  username: string | null;
  caption: string | null;
  sourcePlatform: MediaSourcePlatform | null;
  contentCategory: MediaContentCategory | null;
  width: number | null;
  height: number | null;
  itemIndex: number | null;
  previewUrl: string;
  downloadUrl: string;
}

export interface UploadMediaRequest {
  mediaUrl: string;
  mediaType: StoredMediaType;
  sourceUrl?: string;
  index?: number;
  filename?: string;
  postCode?: string;
  username?: string;
  caption?: string;
  sourcePlatform?: MediaSourcePlatform;
  contentCategory?: MediaContentCategory;
  width?: number;
  height?: number;
}

export interface MediaCheckResponse {
  configured: boolean;
  uploaded: Record<string, StoredMediaRecord>;
}

export interface MediaLibraryResponse {
  configured: boolean;
  r2Configured: boolean;
  items: StoredMediaRecord[];
  total: number;
  counts: {
    all: number;
    image: number;
    video: number;
    thumbnail: number;
  };
  page: number;
  limit: number;
  error?: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

export function mediaTypeLabel(type: StoredMediaType): string {
  if (type === "video") return "Video";
  if (type === "thumbnail") return "Thumbnail";
  return "Image";
}

export function extractPostCodeFromUrl(link?: string | null): string | null {
  if (!link) return null;
  const match = String(link).match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/i);
  return match?.[1] || null;
}
