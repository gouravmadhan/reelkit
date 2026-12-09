import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { resolveInstagramResilient, type ResilientMediaItem } from "@/lib/instagram/resilient";
import { isSharePath, resolveShareUrl } from "@/lib/instagram/share";
import { normalizePostUrl } from "@/lib/instagram/url";

export const maxDuration = 30;

const RESILIENT_FALLBACK_TIMEOUT_MS = 12_000;

type MediaItem = ResilientMediaItem;

function isSupportedPath(url: URL): boolean {
  const pathname = url.pathname.replace(/\/+$/, "").toLowerCase();
  return (
    /^\/(p|reel|tv|reels)\/[^/]+$/.test(pathname) || isSharePath(pathname)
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

    const media: MediaItem[] | null = await resolveResilientFallback(postUrl);

    const durationMs = Date.now() - startedAt;

    if (!media?.length) {
      return NextResponse.json(
        {
          error:
            "No downloadable public Instagram media was exposed by the resolver. Please try the link again.",
          requestId,
        },
        { status: 502, headers: { "X-Request-Id": requestId } },
      );
    }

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
