import { NextResponse } from "next/server";
import { extractInstagramMedia } from "@/lib/instagram/extract";
import { resolveInstagramResilient } from "@/lib/instagram/resilient";
import { serializeMediaDocument } from "@/lib/media-serializer";
import {
  extractPostCodeFromUrl,
  type MediaContentCategory,
  type MediaSourcePlatform,
  type StoredMediaType,
} from "@/lib/media-types";
import {
  buildCanonicalKey,
  getExtensionFromMimeOrUrl,
  getMaxUploadSizeBytes,
  isContentTypeCompatible,
  isSnapchatMediaHost,
  sanitizeFilename,
  sniffMediaHeader,
  validateMediaUrl,
  validateOptionalInstagramSourceUrl,
  validateOptionalMediaSourceUrl,
} from "@/lib/media-validation";
import { getMediaCollection, isMongoConfigured, type MediaDocument } from "@/lib/mongodb";
import {
  buildR2ObjectKey,
  buildR2ReferenceUrl,
  deleteObjectFromR2,
  getR2ConfigStatus,
  uploadStreamToR2,
} from "@/lib/r2";

export const runtime = "nodejs";
export const maxDuration = 60;

const VALID_MEDIA_TYPES = new Set<StoredMediaType>(["image", "video", "thumbnail"]);
const VALID_PLATFORMS = new Set<MediaSourcePlatform>(["instagram", "snapchat"]);
const VALID_CATEGORIES = new Set<MediaContentCategory>([
  "posts",
  "current-stories",
  "stories",
  "spotlight",
  "other",
]);

function categoryFromInstagramSource(sourceUrl: string | null): MediaContentCategory | null {
  if (!sourceUrl) return null;
  const segments = new URL(sourceUrl).pathname.toLowerCase().split("/");
  if (segments.includes("stories")) return "stories";
  if (segments.some((segment) => ["p", "reel", "reels", "tv"].includes(segment))) {
    return "posts";
  }
  return "other";
}

async function fetchUpstreamMedia(
  mediaUrl: string,
  sourcePlatform: MediaSourcePlatform | null
): Promise<Response> {
  return fetch(mediaUrl, {
    method: "GET",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
      Accept: "*/*",
      Referer:
        sourcePlatform === "snapchat"
          ? "https://www.snapchat.com/"
          : "https://www.instagram.com/",
    },
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(90_000),
  });
}

async function refreshExpiredMediaUrl(
  sourceUrl: string,
  index: number,
  mediaType: StoredMediaType
): Promise<string | null> {
  const tryExtractors = [
    () => resolveInstagramResilient(sourceUrl),
    () => extractInstagramMedia(sourceUrl),
  ];

  for (const run of tryExtractors) {
    try {
      const freshMedia = await run();
      const selected = freshMedia[index] || freshMedia[0];
      if (!selected) continue;
      const candidate =
        mediaType === "thumbnail"
          ? selected.thumbnail
          : selected.download_url || selected.url;
      if (candidate) return candidate;
    } catch {
      // Try next strategy.
    }
  }
  return null;
}

function createValidatedStream(
  source: ReadableStream<Uint8Array>,
  expectedType: StoredMediaType,
  declaredContentType: string,
  maxBytes: number
) {
  let totalBytes = 0;
  let headerChecked = false;
  let headerBuffer = new Uint8Array(0);
  let sniffedResult: ReturnType<typeof sniffMediaHeader> = null;
  const expectedKind = expectedType === "video" ? "video" : "image";

  const validateHeader = (bytes: Uint8Array) => {
    const sniffed = sniffMediaHeader(bytes);
    sniffedResult = sniffed;

    if (sniffed) {
      if (sniffed.kind !== expectedKind) {
        throw new Error(
          `Expected ${expectedKind} content, but upstream returned ${sniffed.mime}.`
        );
      }
      return;
    }

    const cleanMime = declaredContentType.toLowerCase().split(";")[0].trim();
    const mimeMatches =
      expectedKind === "video"
        ? cleanMime.startsWith("video/")
        : cleanMime.startsWith("image/");
    if (!mimeMatches) {
      throw new Error(
        "The media source returned an invalid or expired file instead of media."
      );
    }
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        throw new Error(
          `Media file exceeds the maximum allowed upload size of ${Math.round(maxBytes / (1024 * 1024))} MB.`
        );
      }

      if (!headerChecked) {
        const combined = new Uint8Array(headerBuffer.length + chunk.length);
        combined.set(headerBuffer);
        combined.set(chunk, headerBuffer.length);
        headerBuffer = combined;

        if (headerBuffer.length >= 16) {
          headerChecked = true;
          validateHeader(headerBuffer);
          controller.enqueue(headerBuffer);
          headerBuffer = new Uint8Array(0);
        }
        return;
      }

      controller.enqueue(chunk);
    },
    flush(controller) {
      if (!headerChecked) {
        if (headerBuffer.length === 0) {
          throw new Error("The fetched media file was empty.");
        }
        headerChecked = true;
        validateHeader(headerBuffer);
        controller.enqueue(headerBuffer);
        headerBuffer = new Uint8Array(0);
      }
    },
  });

  return {
    stream: source.pipeThrough(transform),
    getStats: () => ({ totalBytes, sniffed: sniffedResult }),
  };
}

export async function POST(request: Request) {
  try {
    const r2Status = getR2ConfigStatus();
    if (!r2Status.configured) {
      return NextResponse.json(
        {
          error: `Cloudflare R2 is not configured. Set ${r2Status.missing.join(", ")} in environment variables.`,
        },
        { status: 503 }
      );
    }

    if (!isMongoConfigured()) {
      return NextResponse.json(
        { error: "MongoDB is not configured. Set MONGODB_URI in environment variables." },
        { status: 503 }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    const rawMediaUrl = typeof body.mediaUrl === "string" ? body.mediaUrl.trim() : "";
    const mediaType = body.mediaType as StoredMediaType;

    if (!rawMediaUrl) {
      return NextResponse.json({ error: "Missing mediaUrl." }, { status: 400 });
    }
    if (!VALID_MEDIA_TYPES.has(mediaType)) {
      return NextResponse.json(
        { error: "Invalid mediaType. Must be image, video, or thumbnail." },
        { status: 400 }
      );
    }

    let validatedMediaUrl: URL;
    try {
      validatedMediaUrl = validateMediaUrl(rawMediaUrl);
    } catch {
      return NextResponse.json(
        { error: "Media URL must be an HTTPS URL from an allowed media CDN host." },
        { status: 400 }
      );
    }

    const rawSourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl : undefined;
    const requestedPlatform =
      typeof body.sourcePlatform === "string" ? body.sourcePlatform : undefined;
    if (
      body.sourcePlatform !== undefined &&
      (!requestedPlatform || !VALID_PLATFORMS.has(requestedPlatform as MediaSourcePlatform))
    ) {
      return NextResponse.json({ error: "Invalid source platform." }, { status: 400 });
    }
    const sourcePlatform =
      (requestedPlatform as MediaSourcePlatform | undefined) ??
      (validateOptionalInstagramSourceUrl(rawSourceUrl) ? "instagram" : null);
    const sourceUrl = validateOptionalMediaSourceUrl(rawSourceUrl, sourcePlatform);
    if (requestedPlatform && rawSourceUrl && !sourceUrl) {
      return NextResponse.json(
        { error: "The source URL does not match the selected platform." },
        { status: 400 }
      );
    }
    if (sourcePlatform === "snapchat" && !sourceUrl) {
      return NextResponse.json(
        { error: "A valid Snapchat profile URL is required for Snapchat uploads." },
        { status: 400 }
      );
    }
    if (sourcePlatform === "snapchat" && !isSnapchatMediaHost(validatedMediaUrl.hostname)) {
      return NextResponse.json(
        { error: "Snapchat media must come from an approved Snapchat CDN host." },
        { status: 400 }
      );
    }
    if (
      body.contentCategory !== undefined &&
      (typeof body.contentCategory !== "string" ||
        !VALID_CATEGORIES.has(body.contentCategory as MediaContentCategory))
    ) {
      return NextResponse.json({ error: "Invalid content category." }, { status: 400 });
    }
    const requestedCategory =
      typeof body.contentCategory === "string" &&
      VALID_CATEGORIES.has(body.contentCategory as MediaContentCategory)
        ? (body.contentCategory as MediaContentCategory)
        : null;
    const contentCategory =
      requestedCategory ??
      (sourcePlatform === "instagram"
        ? categoryFromInstagramSource(sourceUrl) || "other"
        : "other");
    const requestedIndex =
      typeof body.index === "number" && Number.isInteger(body.index) && body.index >= 0
        ? body.index
        : 0;

    const canonicalKey = buildCanonicalKey(validatedMediaUrl.toString(), mediaType);
    const collection = await getMediaCollection();

    const existing = await collection.findOne({ canonicalKey });
    if (existing) {
      return NextResponse.json(
        {
          success: true,
          alreadyUploaded: true,
          item: await serializeMediaDocument(existing),
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    let activeUrl = validatedMediaUrl.toString();
    let upstream = await fetchUpstreamMedia(activeUrl, sourcePlatform);

    if (!upstream.ok && sourceUrl && sourcePlatform === "instagram") {
      const refreshed = await refreshExpiredMediaUrl(sourceUrl, requestedIndex, mediaType);
      if (refreshed && refreshed !== activeUrl) {
        try {
          const revalidated = validateMediaUrl(refreshed);
          const retry = await fetchUpstreamMedia(revalidated.toString(), sourcePlatform);
          if (retry.ok) {
            upstream = retry;
            activeUrl = revalidated.toString();
          }
        } catch {
          // Keep original error handling below.
        }
      }
    }

    if (!upstream.ok || !upstream.body) {
      const expiredHint =
        upstream.status === 403 || upstream.status === 410 || upstream.status === 404
          ? "The media link appears to have expired. Re-extract the profile or post and try again."
          : `The media CDN returned HTTP ${upstream.status}. Please try again.`;
      return NextResponse.json({ error: expiredHint }, { status: 502 });
    }

    const declaredContentType =
      upstream.headers.get("content-type") || "application/octet-stream";
    if (!isContentTypeCompatible(declaredContentType, mediaType)) {
      return NextResponse.json(
        {
          error: `Unexpected content type "${declaredContentType}" for ${mediaType}. The source link may have expired.`,
        },
        { status: 422 }
      );
    }

    const maxBytes = getMaxUploadSizeBytes();
    const declaredLength = Number.parseInt(
      upstream.headers.get("content-length") || "",
      10
    );
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return NextResponse.json(
        {
          error: `Media file (${Math.round(declaredLength / (1024 * 1024))} MB) exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        },
        { status: 413 }
      );
    }

    const initialExt = getExtensionFromMimeOrUrl(declaredContentType, activeUrl, mediaType);
    const postCode =
      (typeof body.postCode === "string" && body.postCode.trim()) ||
      extractPostCodeFromUrl(sourceUrl) ||
      null;
    const username =
      typeof body.username === "string" && body.username.trim()
        ? body.username.trim().slice(0, 64)
        : null;
    const fallbackStem = [username, postCode, String(requestedIndex + 1), mediaType === "thumbnail" ? "thumbnail" : ""]
      .filter(Boolean)
      .join("-") || `reelkit-${requestedIndex + 1}`;
    const rawFilename =
      typeof body.filename === "string" ? body.filename : undefined;
    const originalFilename = sanitizeFilename(rawFilename, initialExt, fallbackStem);

    const r2Key = buildR2ObjectKey(mediaType, originalFilename, canonicalKey);
    const validated = createValidatedStream(
      upstream.body,
      mediaType,
      declaredContentType,
      maxBytes
    );

    const resolvedMime =
      declaredContentType !== "application/octet-stream" &&
      declaredContentType !== "binary/octet-stream"
        ? declaredContentType.split(";")[0].trim()
        : mediaType === "video"
          ? "video/mp4"
          : "image/jpeg";

    try {
      await uploadStreamToR2({
        key: r2Key,
        body: validated.stream,
        contentType: resolvedMime,
        metadata: {
          mediatype: mediaType,
          ...(sourcePlatform ? { sourceplatform: sourcePlatform } : {}),
          ...(contentCategory ? { contentcategory: contentCategory } : {}),
          ...(postCode ? { postcode: postCode } : {}),
        },
      });
    } catch (uploadError) {
      console.error("R2 STREAM UPLOAD ERROR:", uploadError);
      const message =
        uploadError instanceof Error
          ? uploadError.message
          : "Failed to upload media stream to Cloudflare R2.";
      return NextResponse.json({ error: message }, { status: 502 });
    }

    const { totalBytes, sniffed } = validated.getStats();
    const finalMime = sniffed?.mime || resolvedMime;
    const finalFormat = sniffed?.ext || initialExt;
    const finalFilename = sanitizeFilename(
      rawFilename || originalFilename,
      finalFormat,
      fallbackStem
    );

    const doc: MediaDocument = {
      canonicalKey,
      r2Key,
      r2Url: buildR2ReferenceUrl(r2Key),
      mediaType,
      originalFilename: finalFilename,
      format: finalFormat,
      mimeType: finalMime,
      fileSize: totalBytes,
      uploadedAt: new Date(),
      postCode,
      username,
      caption:
        typeof body.caption === "string" && body.caption.trim()
          ? body.caption.trim().slice(0, 2200)
          : null,
      sourcePlatform,
      contentCategory,
      originalMediaUrl: activeUrl,
      width:
        typeof body.width === "number" && Number.isFinite(body.width)
          ? Math.round(body.width)
          : null,
      height:
        typeof body.height === "number" && Number.isFinite(body.height)
          ? Math.round(body.height)
          : null,
      itemIndex: requestedIndex,
    };

    try {
      const insertResult = await collection.insertOne(doc);
      doc._id = insertResult.insertedId;
      return NextResponse.json(
        {
          success: true,
          alreadyUploaded: false,
          item: await serializeMediaDocument(doc),
        },
        { status: 201, headers: { "Cache-Control": "no-store" } }
      );
    } catch (dbError: unknown) {
      // Handle concurrent duplicate upload race safely without leaving orphans in R2.
      const isDuplicate =
        typeof dbError === "object" &&
        dbError !== null &&
        "code" in dbError &&
        (dbError as { code?: number }).code === 11000;

      await deleteObjectFromR2(r2Key).catch((cleanupErr) => {
        console.error("R2 CLEANUP ERROR AFTER DB FAILURE:", cleanupErr);
      });

      if (isDuplicate) {
        const winner = await collection.findOne({ canonicalKey });
        if (winner) {
          return NextResponse.json(
            {
              success: true,
              alreadyUploaded: true,
              item: await serializeMediaDocument(winner),
            },
            { status: 200, headers: { "Cache-Control": "no-store" } }
          );
        }
      }

      throw dbError;
    }
  } catch (error) {
    console.error("MEDIA UPLOAD ROUTE ERROR:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unexpected error while uploading media to Cloudflare R2.",
      },
      { status: 500 }
    );
  }
}
