export interface MediaItem {
  url?: string;
  download_url?: string;
  thumbnail?: string;
  type?: string;
  caption?: string;
  source_url?: string;
  filename?: string;
  width?: number;
  height?: number;
  filesize_bytes?: number;
}

export function mediaUrlOf(item: MediaItem): string | undefined {
  return item.download_url || item.url;
}

export function buildDownloadEndpoint(
  mediaUrl: string,
  index: number,
  sourceUrl?: string,
  kind?: "thumbnail",
  name?: string
): string {
  const params = new URLSearchParams({ url: mediaUrl, index: String(index) });
  if (name) params.set("name", name);
  if (sourceUrl) params.set("source", sourceUrl);
  if (kind) params.set("kind", kind);
  return `/api/download/file?${params.toString()}`;
}

/** Fetches a file through the download proxy and returns its blob and filename. */
export async function fetchFile(
  endpoint: string,
  fallbackName: string
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(endpoint, { cache: "no-store" });
  const contentType = response.headers.get("content-type") || "";

  if (!response.ok || contentType.includes("application/json")) {
    let message = "Download failed. Please try again.";
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch {
      // Keep fallback message.
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  if (!blob.size) throw new Error("The downloaded file was empty. Please try again.");

  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  return { blob, filename: match?.[1] || fallbackName };
}

export function saveBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

const at = (b: Uint8Array, i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

/** Recognises real media files by their first bytes, so a saved file is never an error page with a .mp4 name. */
export function sniff(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length > 12 && at(b, 4, "ftyp")) return { mime: "video/mp4", ext: "mp4" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length > 12 && at(b, 0, "RIFF") && at(b, 8, "WEBP")) return { mime: "image/webp", ext: "webp" };
  if (b[0] === 0x89 && at(b, 1, "PNG")) return { mime: "image/png", ext: "png" };
  return null;
}

/**
 * Fetches a media file and verifies it is really a video or photo. Tries the browser directly first,
 * then the site's own download route. Returns the blob and the correct file extension.
 */
export async function fetchVerified(
  url: string,
  wantVideo: boolean,
  index = 0
): Promise<{ blob: Blob; ext: string }> {
  const attempts: Array<() => Promise<Response>> = [
    () => fetch(url, { referrerPolicy: "no-referrer" }),
    () => fetch(buildDownloadEndpoint(url, index), { cache: "no-store" }),
  ];
  const problems: string[] = [];
  for (const attempt of attempts) {
    try {
      const response = await attempt();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const kind = sniff(bytes);
      if (!kind || kind.mime.startsWith("video") !== wantVideo) {
        throw new Error(`the file wasn't a ${wantVideo ? "video" : "photo"}`);
      }
      return { blob: new Blob([bytes], { type: kind.mime }), ext: kind.ext };
    } catch (err) {
      problems.push(err instanceof Error ? err.message : "failed");
    }
  }
  throw new Error(
    `Couldn't download this file (${problems.join("; ")}). The link may have expired — paste a fresh page source.`
  );
}
