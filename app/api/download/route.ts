import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  resolveInstagramResilient,
  type ResilientMediaItem,
} from "@/lib/instagram/resilient";
import { isSharePath, resolveShareUrl } from "@/lib/instagram/share";
import { normalizePostUrl } from "@/lib/instagram/url";
import { validateMediaUrl } from "@/lib/media-validation";

export const maxDuration = 30;

const RESILIENT_FALLBACK_TIMEOUT_MS = 12_000;
const SIZE_PROBE_TIMEOUT_MS = 2_500;
const SIZE_PROBE_LIMIT = 20;

type MediaItem = ResilientMediaItem;

function isSupportedPath(url: URL): boolean {
  const pathname = url.pathname.replace(/\/+$/, "").toLowerCase();
  return (
    /^\/(p|reel|tv|reels)\/[^/]+$/.test(pathname) || isSharePath(pathname)
  );
}

async function probeFileSize(rawUrl: string): Promise<number | undefined> {
  let targetUrl: string;
  try {
    targetUrl = validateMediaUrl(rawUrl).toString();
  } catch {
    return undefined;
  }

  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
    Accept: "*/*",
    Referer: "https://www.instagram.com/",
  };

  try {
    const head = await fetch(targetUrl, {
      method: "HEAD",
      headers,
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(SIZE_PROBE_TIMEOUT_MS),
    });
    if (head.ok) {
      const len = Number.parseInt(head.headers.get("content-length") || "", 10);
      if (Number.isFinite(len) && len > 0) return len;
    }
  } catch {
    // Fall back to a 1-byte range request below.
  }

  try {
    const range = await fetch(targetUrl, {
      method: "GET",
      headers: { ...headers, Range: "bytes=0-0" },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(SIZE_PROBE_TIMEOUT_MS),
    });
    await range.body?.cancel().catch(() => undefined);
    if (range.ok || range.status === 206) {
      const contentRange = range.headers.get("content-range") || "";
      const match = contentRange.match(/\/(\d+)$/);
      if (match?.[1]) {
        const total = Number.parseInt(match[1], 10);
        if (Number.isFinite(total) && total > 0) return total;
      }
      const len = Number.parseInt(range.headers.get("content-length") || "", 10);
      if (Number.isFinite(len) && len > 0 && range.status === 200) return len;
    }
  } catch {
    // Size probe is best-effort only.
  }

  return undefined;
}

async function attachFileSizes(items: MediaItem[]): Promise<MediaItem[]> {
  if (!items.length || items.length > SIZE_PROBE_LIMIT) return items;

  const sizes = await Promise.all(
    items.map(async (item) => {
      if (typeof item.filesize_bytes === "number" && item.filesize_bytes > 0) {
        return item.filesize_bytes;
      }
      const target = item.download_url || item.url;
      return target ? probeFileSize(target) : undefined;
    })
  );

  return items.map((item, idx) =>
    sizes[idx] ? { ...item, filesize_bytes: sizes[idx] } : item
  );
}

async function resolveResilientFallback(url: string): Promise<MediaItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESILIENT_FALLBACK_TIMEOUT_MS);

  try {
    return await Promise.race([
      resolveInstagramResilient(url),
      new Promise<MediaItem[]>((_, reject) => {
        controller.signal.addEventListener("abort", () => {
          reject(new Error("Resilient Instagram extraction timed out."));
        });
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const requestId = randomUUID();
  try {
    const body = await request.json();
    const rawUrl = body?.url;

    if (!rawUrl || typeof rawUrl !== "string") {
      return NextResponse.json(
        { error: "Please enter an Instagram URL." },
        { status: 400, headers: { "X-Request-Id": requestId } },
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl.trim());
    } catch {
      return NextResponse.json(
        { error: "Please enter a valid Instagram URL." },
        { status: 400, headers: { "X-Request-Id": requestId } },
      );
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    if (
      parsedUrl.protocol !== "https:" ||
      (hostname !== "instagram.com" && hostname !== "www.instagram.com")
    ) {
      return NextResponse.json(
        { error: "Please enter a valid Instagram URL." },
        { status: 400, headers: { "X-Request-Id": requestId } },
      );
    }

    // /<username>/p/<code>/ is the same post as /p/<code>/.
    parsedUrl = normalizePostUrl(parsedUrl);

    if (!isSupportedPath(parsedUrl)) {
      return NextResponse.json(
        {
          error:
            "Paste a public Instagram post, Reel, or video URL. Profile and private-account URLs are not supported.",
        },
        { status: 400, headers: { "X-Request-Id": requestId } },
      );
    }

    const startedAt = Date.now();

    // Share links (/share/...) redirect to the real post; read that address first.
    let postUrl = parsedUrl.toString();
    let resolvedUrl: string | undefined;
    if (isSharePath(parsedUrl.pathname)) {
      try {
        resolvedUrl = await resolveShareUrl(postUrl);
        postUrl = resolvedUrl;
      } catch (error) {
        console.warn("INSTAGRAM SHARE RESOLVE FAILED", { requestId, error });
        return NextResponse.json(
          {
            error:
              "Couldn't resolve that share link. Open it in your browser and paste the full post or Reel address instead.",
            requestId,
          },
          { status: 502, headers: { "X-Request-Id": requestId } },
        );
      }
    }

    const rawMedia: MediaItem[] | null = await resolveResilientFallback(postUrl);

    if (!rawMedia?.length) {
      return NextResponse.json(
        {
          error:
            "No downloadable public Instagram media was exposed by the resolver. Please try the link again.",
          requestId,
        },
        { status: 502, headers: { "X-Request-Id": requestId } },
      );
    }

    const media = await attachFileSizes(rawMedia);
    const durationMs = Date.now() - startedAt;

    console.info("INSTAGRAM RESULT", {
      requestId,
      mediaCount: media.length,
      hasCaption: media.some((item) => Boolean(item.caption)),
      durationMs,
    });

    return NextResponse.json(
      {
        success: true,
        media,
        meta: {
          requestId,
          mediaCount: media.length,
          durationMs,
          ...(resolvedUrl ? { resolvedUrl } : {}),
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "X-Request-Id": requestId,
        },
      },
    );
  } catch (error) {
    console.error("INSTAGRAM EXTRACTION ERROR", {
      requestId,
      error,
    });

    return NextResponse.json(
      {
        error: "We could not prepare that Instagram media. Check that the post is public and try again.",
        requestId,
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store",
          "X-Request-Id": requestId,
        },
      },
    );
  }
}
