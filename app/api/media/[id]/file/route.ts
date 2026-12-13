import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { getMediaCollection, isMongoConfigured } from "@/lib/mongodb";
import {
  createPresignedR2Url,
  getR2ConfigStatus,
  getR2ObjectStream,
} from "@/lib/r2";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid media ID." }, { status: 400 });
    }

    const r2Status = getR2ConfigStatus();
    if (!r2Status.configured || !isMongoConfigured()) {
      return NextResponse.json(
        { error: "Storage or database is not configured." },
        { status: 503 }
      );
    }

    const collection = await getMediaCollection();
    const doc = await collection.findOne({ _id: new ObjectId(id) });
    if (!doc) {
      return NextResponse.json({ error: "Media item not found." }, { status: 404 });
    }

    const url = new URL(request.url);
    const isDownload = url.searchParams.get("download") === "1";

    if (isDownload && url.searchParams.get("proxy") === "1") {
      const { body, contentLength } = await getR2ObjectStream(doc.r2Key);
      return new Response(body, {
        headers: {
          "Cache-Control": "no-store, private",
          "Content-Type": doc.mimeType,
          "Content-Disposition": `attachment; filename="${doc.originalFilename.replace(/["\\\r\n]/g, "_")}"`,
          "X-Content-Type-Options": "nosniff",
          ...(contentLength !== undefined
            ? { "Content-Length": String(contentLength) }
            : {}),
        },
      });
    }

    if (!isDownload && r2Status.hasPublicUrl) {
      return NextResponse.redirect(doc.r2Url, {
        status: 307,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const signedUrl = await createPresignedR2Url(doc.r2Key, {
      expiresInSeconds: isDownload ? 300 : 3600,
      ...(isDownload ? { downloadFilename: doc.originalFilename } : {}),
      ...(!isDownload ? { inlineMimeType: doc.mimeType } : {}),
    });

    return NextResponse.redirect(signedUrl, {
      status: 307,
      headers: {
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("MEDIA FILE REDIRECT ERROR:", error);
    return NextResponse.json(
      { error: "Unable to generate media access URL." },
      { status: 500 }
    );
  }
}
