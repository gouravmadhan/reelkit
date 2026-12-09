import type {
  MediaCheckResponse,
  StoredMediaRecord,
  StoredMediaType,
  UploadMediaRequest,
} from "@/lib/media-types";

export function uploadLookupKey(mediaType: StoredMediaType, mediaUrl: string): string {
  return `${mediaType}:${mediaUrl}`;
}

export async function checkUploadedMedia(
  items: Array<{ mediaUrl: string; mediaType: StoredMediaType }>
): Promise<Record<string, StoredMediaRecord>> {
  if (!items.length) return {};
  try {
    const response = await fetch("/api/media/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
      cache: "no-store",
    });
    if (!response.ok) return {};
    const data = (await response.json()) as MediaCheckResponse;
    return data?.uploaded ?? {};
  } catch {
    return {};
  }
}

export class SessionExpiredError extends Error {
  constructor() {
    super("Your 30-day session has expired. Redirecting to sign in…");
    this.name = "SessionExpiredError";
  }
}

export async function uploadMediaToR2(
  payload: UploadMediaRequest
): Promise<{ alreadyUploaded: boolean; item: StoredMediaRecord }> {
  const response = await fetch("/api/media/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (response.status === 401) {
    throw new SessionExpiredError();
  }

  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    alreadyUploaded?: boolean;
    item?: StoredMediaRecord;
    error?: string;
  } | null;

  if (!response.ok || !data?.item) {
    throw new Error(
      data?.error || "Failed to upload media to Cloudflare R2. Please try again."
    );
  }

  return {
    alreadyUploaded: Boolean(data.alreadyUploaded),
    item: data.item,
  };
}
