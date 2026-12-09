import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { getMediaCollection, isMongoConfigured } from "@/lib/mongodb";
import { deleteObjectFromR2, getR2ConfigStatus } from "@/lib/r2";

export const runtime = "nodejs";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid media ID." }, { status: 400 });
    }

    const r2Status = getR2ConfigStatus();
    if (!r2Status.configured) {
      return NextResponse.json(
        { error: "Cloudflare R2 is not configured." },
        { status: 503 }
      );
    }

    if (!isMongoConfigured()) {
      return NextResponse.json(
        { error: "MongoDB is not configured." },
        { status: 503 }
      );
    }

    const objectId = new ObjectId(id);
    const collection = await getMediaCollection();
    const doc = await collection.findOne({ _id: objectId });

    if (!doc) {
      return NextResponse.json({ error: "Media item not found." }, { status: 404 });
    }

    // Delete from R2 first so we never leave an orphaned blob if R2 fails.
    await deleteObjectFromR2(doc.r2Key);
    await collection.deleteOne({ _id: objectId });

    return NextResponse.json(
      { success: true, deletedId: id },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("MEDIA DELETE ERROR:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete media from R2 and MongoDB.",
      },
      { status: 500 }
    );
  }
}
