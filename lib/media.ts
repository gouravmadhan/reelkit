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
  fallbackName: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(endpoint, { cache: "no-store", signal });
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
  index = 0,
  signal?: AbortSignal,
  failureHint = "paste a fresh page source"
): Promise<{ blob: Blob; ext: string }> {
  const attempts: Array<() => Promise<Response>> = [
    () => fetch(url, { referrerPolicy: "no-referrer", signal }),
    () => fetch(buildDownloadEndpoint(url, index), { cache: "no-store", signal }),
  ];
  const problems: string[] = [];
  for (const attempt of attempts) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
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
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      problems.push(err instanceof Error ? err.message : "failed");
    }
  }
  throw new Error(
    `Couldn't download this file (${problems.join("; ")}). The link may have expired — ${failureHint}.`
  );
}

export const BULK_DOWNLOAD_GAP_MS = 1500;

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Downloads items one by one with a delay between files so browsers save each file without zipping. */
export async function downloadSequentially<T>(
  items: T[],
  options: {
    gapMs?: number;
    signal?: AbortSignal;
    onProgress?: (completed: number, total: number, currentItem: T) => void;
    fetchItem: (item: T, index: number) => Promise<{ blob: Blob; filename: string }>;
  }
): Promise<{ downloaded: number; cancelled: boolean }> {
  const gapMs = options.gapMs ?? BULK_DOWNLOAD_GAP_MS;
  let downloaded = 0;

  for (let i = 0; i < items.length; i++) {
    if (options.signal?.aborted) {
      return { downloaded, cancelled: true };
    }
    const current = items[i];
    options.onProgress?.(downloaded, items.length, current);

    try {
      const { blob, filename } = await options.fetchItem(current, i);
      if (options.signal?.aborted) {
        return { downloaded, cancelled: true };
      }
      saveBlob(blob, filename);
      downloaded += 1;
      options.onProgress?.(downloaded, items.length, current);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return { downloaded, cancelled: true };
      }
      throw err;
    }

    if (i < items.length - 1) {
      try {
        await waitWithSignal(gapMs, options.signal);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return { downloaded, cancelled: true };
        }
        throw err;
      }
    }
  }

  return { downloaded, cancelled: false };
}
