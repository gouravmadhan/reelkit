import { unstable_cache } from "next/cache";
import { resolveInstagramDirect, type MediaItem } from "./direct";
import { normalizePostUrl } from "./url";

function normalizeInstagramUrl(url: string): string {
  const parsed = normalizePostUrl(new URL(url.trim()));
  parsed.protocol = "https:";
  parsed.hostname = "www.instagram.com";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function isInstagramUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return parsed.protocol === "https:" && (host === "instagram.com" || host === "www.instagram.com");
  } catch {
    return false;
  }
}

/** Used by /api/download/file to refresh an expired CDN link from the source post. */
export async function extractInstagramMedia(url: string): Promise<MediaItem[]> {
  const normalized = normalizeInstagramUrl(url);
  if (!isInstagramUrl(normalized)) throw new Error("Only public Instagram URLs are supported.");

  const cachedExtractor = unstable_cache(
    () => resolveInstagramDirect(normalized),
    ["instagram-media-v15", normalized],
    { revalidate: 120 }
  );

  return cachedExtractor();
}
