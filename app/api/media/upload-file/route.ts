import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";
import {
  getExtensionFromMimeOrUrl,
  getMaxUploadSizeBytes,
  isContentTypeCompatible,
  sanitizeFilename,
  sniffMediaHeader,
} from "@/lib/media-validation";
import { getMediaCollection, isMongoConfigured, type MediaDocument } from "@/lib/mongodb";
import {
  buildR2ObjectKey,
  buildR2ReferenceUrl,
  deleteObjectFromR2,
  getR2ConfigStatus,
  uploadStreamToR2,
} from "@/lib/r2";
import { serializeMediaDocument } from "@/lib/media-serializer";
import type { StoredMediaType } from "@/lib/media-types";

export const runtime = "nodejs";
export const maxDuration = 60;

type UploadMediaType = Extract<StoredMediaType, "image" | "video">;

function createValidatedStream(
  source: ReadableStream<Uint8Array>,
  mediaType: UploadMediaType,
  declaredContentType: string,
  maxBytes: number
) {
  let totalBytes = 0;
  let headerBuffer = new Uint8Array(0);
  let sniffed: ReturnType<typeof sniffMediaHeader> = null;
  let headerChecked = false;

  const validateHeader = (bytes: Uint8Array) => {
    sniffed = sniffMediaHeader(bytes);
    if (!sniffed) {
      throw new Error("Unsupported or invalid photo/video file format.");
    }
    if (sniffed.kind !== mediaType) {
      throw new Error(`The uploaded file content is not a ${mediaType}.`);
    }
    if (!isContentTypeCompatible(declaredContentType, mediaType)) {
      throw new Error(`The uploaded file MIME type does not match ${mediaType} content.`);
    }
  };

  const stream = source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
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
          if (headerBuffer.length < 16) return;

          validateHeader(headerBuffer);
          controller.enqueue(headerBuffer);
          headerBuffer = new Uint8Array(0);
          headerChecked = true;
          return;
        }

        controller.enqueue(chunk);
      },
      flush(controller) {
        if (!headerChecked) {
          if (headerBuffer.length === 0) {
            throw new Error("The uploaded file is empty.");
          }
          validateHeader(headerBuffer);
          controller.enqueue(headerBuffer);
          headerBuffer = new Uint8Array(0);
          headerChecked = true;
        }
      },
    })
  );

  return {
    stream,
    getStats: () => ({ totalBytes, sniffed }),
  };
}

export async function POST(request: NextRequest) {
  if (!verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value).valid) {
    return NextResponse.json(
      { error: "Authentication required. Your session has expired or you are signed out." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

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

    const mediaType = request.headers.get("x-media-type");
    if (mediaType !== "image" && mediaType !== "video") {
      return NextResponse.json(
        { error: "Only photo and video uploads are supported." },
        { status: 400 }
      );
    }
    if (!request.body) {
      return NextResponse.json({ error: "Missing uploaded file." }, { status: 400 });
    }

    const maxBytes = getMaxUploadSizeBytes();
    const declaredLength = Number.parseInt(request.headers.get("content-length") || "", 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return NextResponse.json(
        {
          error: `Media file (${Math.round(declaredLength / (1024 * 1024))} MB) exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
        },
        { status: 413 }
      );
    }

    const declaredContentType =
      request.headers.get("content-type") || "application/octet-stream";
    if (!isContentTypeCompatible(declaredContentType, mediaType)) {
      return NextResponse.json(
        { error: `The uploaded file MIME type does not match ${mediaType} content.` },
        { status: 415 }
      );
    }

    const canonicalKey = randomUUID();
    const collection = await getMediaCollection();
    if (await collection.findOne({ canonicalKey }, { projection: { _id: 1 } })) {
      return NextResponse.json(
        { error: "Could not generate a unique media key. Please retry the upload." },
        { status: 503 }
      );
    }

    const rawFilename = new URL(request.url).searchParams.get("filename") || undefined;
    const fallbackStem = `reelkit-${mediaType}-${canonicalKey.slice(0, 8)}`;
    const initialExtension = getExtensionFromMimeOrUrl(
      declaredContentType,
      rawFilename || "",
      mediaType
    );
    const originalFilename = sanitizeFilename(rawFilename, initialExtension, fallbackStem);
    const r2Key = buildR2ObjectKey(mediaType, originalFilename, canonicalKey);
    const validated = createValidatedStream(
      request.body,
      mediaType,
      declaredContentType,
      maxBytes
    );

    try {
      await uploadStreamToR2({
        key: r2Key,
        body: validated.stream,
        contentType: declaredContentType.split(";")[0].trim() || "application/octet-stream",
      });
    } catch (uploadError) {
      console.error("R2 FILE UPLOAD ERROR:", uploadError);
      await deleteObjectFromR2(r2Key).catch((cleanupError) => {
        console.error("R2 CLEANUP ERROR AFTER FILE UPLOAD FAILURE:", cleanupError);
      });
      const message =
        uploadError instanceof Error
          ? uploadError.message
          : "Failed to upload media to Cloudflare R2.";
      return NextResponse.json({ error: message }, { status: 502 });
    }

    const { totalBytes, sniffed } = validated.getStats();
    if (!sniffed) {
      await deleteObjectFromR2(r2Key);
      throw new Error("Could not verify the uploaded file format.");
    }

    const finalFilename = sanitizeFilename(rawFilename, sniffed.ext, fallbackStem);
    const doc: MediaDocument = {
      canonicalKey,
      r2Key,
      r2Url: buildR2ReferenceUrl(r2Key),
      mediaType,
      originalFilename: finalFilename,
      format: sniffed.ext,
      mimeType: sniffed.mime,
      fileSize: totalBytes,
      uploadedAt: new Date(),
      postCode: null,
      username: null,
      caption: null,
      sourcePlatform: null,
      contentCategory: "other",
      originalMediaUrl: null,
      width: null,
      height: null,
      itemIndex: null,
    };

    try {
      const result = await collection.insertOne(doc);
      doc._id = result.insertedId;
    } catch (dbError) {
      await deleteObjectFromR2(r2Key).catch((cleanupError) => {
        console.error("R2 CLEANUP ERROR AFTER FILE UPLOAD DB FAILURE:", cleanupError);
      });
      throw dbError;
    }

    return NextResponse.json(
      {
        success: true,
        item: await serializeMediaDocument(doc),
      },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("MEDIA FILE UPLOAD ROUTE ERROR:", error);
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
