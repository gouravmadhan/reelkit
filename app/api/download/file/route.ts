import { NextResponse } from "next/server";
import { extractInstagramMedia } from "@/lib/instagram/extract";
import { sanitizeStem } from "@/lib/filename";
import { isSnapchatMediaHost } from "@/lib/media-validation";

export const maxDuration = 60;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function getExtension(contentType: string, url: string): string {
  const type = contentType.toLowerCase();

  if (type.includes("video/mp4")) return "mp4";
  if (type.includes("video/webm")) return "webm";
  if (type.includes("video/quicktime")) return "mov";
  if (type.includes("image/jpeg")) return "jpg";
  if (type.includes("image/jpg")) return "jpg";
  if (type.includes("image/png")) return "png";
  if (type.includes("image/webp")) return "webp";
  if (type.includes("image/gif")) return "gif";

  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([a-zA-Z0-9]+)$/);
    if (match?.[1]) return match[1].toLowerCase();
  } catch {
    // Ignore extension lookup failures.
  }

  return "bin";
}

function isAllowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  const allowedHosts = [
    "cdninstagram.com",
    "instagram.com",
    "fbcdn.net",
    "fbsbx.com",
  ];

  return allowedHosts.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  ) || isSnapchatMediaHost(host);
}

async function fetchMedia(mediaUrl: string): Promise<Response> {
  let current = new URL(mediaUrl);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await fetch(current, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
        Accept: "*/*",
        Referer: isSnapchatMediaHost(current.hostname)
          ? "https://www.snapchat.com/"
          : "https://www.instagram.com/",
      },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(90000),
    });

    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    const destination = new URL(location, current);
    if (destination.protocol !== "https:" || !isAllowedHost(destination.hostname)) {
      await response.body?.cancel();
      return new Response(null, { status: 502, statusText: "Invalid media redirect" });
    }
    await response.body?.cancel();
    current = destination;
  }
  return new Response(null, { status: 502, statusText: "Too many media redirects" });
}

export async function GET(request: Request) {
  try {
    const requestUrl = new URL(request.url);
    let mediaUrl = requestUrl.searchParams.get("url");
    const sourceUrl = requestUrl.searchParams.get("source");
    const requestedIndex = Math.max(
      0,
      Number.parseInt(requestUrl.searchParams.get("index") || "0", 10) || 0
    );

    const stem = sanitizeStem(requestUrl.searchParams.get("name"));
    const isThumbnail = requestUrl.searchParams.get("kind") === "thumbnail";

    if (!mediaUrl && sourceUrl) {
      let parsedSource: URL;
      try {
        parsedSource = new URL(sourceUrl);
      } catch {
        return NextResponse.json(
          { error: "Invalid Instagram source URL." },
          { status: 400 }
        );
      }

      const sourceHost = parsedSource.hostname.toLowerCase();
      if (
        parsedSource.protocol !== "https:" ||
        (sourceHost !== "instagram.com" && sourceHost !== "www.instagram.com")
      ) {
        return NextResponse.json(
          { error: "Invalid Instagram source URL." },
          { status: 400 }
        );
      }

      const freshMedia = await extractInstagramMedia(sourceUrl);
      const selected = freshMedia[requestedIndex] || freshMedia[0];
      mediaUrl = selected?.download_url || selected?.url || null;
    }

    if (!mediaUrl) {
      return NextResponse.json(
        { error: "Missing download URL." },
        { status: 400 }
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(mediaUrl);
    } catch {
      return NextResponse.json(
        { error: "Invalid download URL." },
        { status: 400 }
      );
    }

    if (parsedUrl.protocol !== "https:" || !isAllowedHost(parsedUrl.hostname)) {
      console.error("Rejected media host:", parsedUrl.hostname);
      return NextResponse.json(
        { error: "Invalid download source." },
        { status: 400 }
      );
    }

    const response = await fetchMedia(mediaUrl);

    if (!response.ok) {
      console.error(
        "Media fetch failed:",
        response.status,
        response.statusText,
        parsedUrl.hostname
      );

      if (sourceUrl) {
        const freshMedia = await extractInstagramMedia(sourceUrl);
        const selected = freshMedia[requestedIndex] || freshMedia[0];
        const freshUrl = selected?.download_url || selected?.url;

        if (freshUrl && freshUrl !== mediaUrl) {
          const retryResponse = await fetchMedia(freshUrl);
          if (retryResponse.ok) {
            return buildDownloadResponse(retryResponse, freshUrl, requestedIndex, stem, isThumbnail);
          }
        }
      }

      return NextResponse.json(
        { error: "Unable to fetch media. Please try the download again." },
        { status: 502 }
      );
    }

    return buildDownloadResponse(response, mediaUrl, requestedIndex, stem, isThumbnail);
  } catch (error) {
    console.error("MEDIA DOWNLOAD ERROR:", error);

    return NextResponse.json(
      { error: "Failed to download media. Please try again." },
      { status: 500 }
    );
  }
}

function buildDownloadResponse(
  response: Response,
  mediaUrl: string,
  index: number,
  stem = "reelkit",
  isThumbnail = false
): NextResponse {
  const contentType =
    response.headers.get("content-type") || "application/octet-stream";
  const extension = getExtension(contentType, mediaUrl);
  const filename = `${stem}-${index + 1}${isThumbnail ? "-thumbnail" : ""}.${extension}`;

  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set(
    "Content-Disposition",
    `attachment; filename="${filename}"`
  );
  headers.set("Cache-Control", "no-store, private");
  headers.set("X-Content-Type-Options", "nosniff");

  const contentLength = response.headers.get("content-length");
  if (contentLength) headers.set("Content-Length", contentLength);

  return new NextResponse(response.body, {
    status: 200,
    headers,
  });
}
