import { NextResponse } from "next/server";
import { serializeMediaDocument } from "@/lib/media-serializer";
import type { StoredMediaRecord, StoredMediaType } from "@/lib/media-types";
import { buildCanonicalKey } from "@/lib/media-validation";
import { getMediaCollection, isMongoConfigured } from "@/lib/mongodb";
import { getR2ConfigStatus } from "@/lib/r2";

export const runtime = "nodejs";

const VALID_TYPES = new Set<StoredMediaType>(["image", "video", "thumbnail"]);

interface CheckItem {
  mediaUrl: string;
  mediaType: StoredMediaType;
}

export async function POST(request: Request) {
  try {
    if (!isMongoConfigured() || !getR2ConfigStatus().configured) {
      return NextResponse.json(
        { configured: false, uploaded: {} },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      items?: CheckItem[];
    } | null;

    const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 120) : [];
    const validItems = rawItems.filter(
      (item): item is CheckItem =>
        Boolean(
          item &&
            typeof item.mediaUrl === "string" &&
            item.mediaUrl.trim() &&
            VALID_TYPES.has(item.mediaType)
        )
    );

    if (!validItems.length) {
      return NextResponse.json(
        { configured: true, uploaded: {} },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const keyToInputKeys = new Map<string, string[]>();
    for (const item of validItems) {
      const canonical = buildCanonicalKey(item.mediaUrl, item.mediaType);
      const lookupKey = `${item.mediaType}:${item.mediaUrl}`;
      const list = keyToInputKeys.get(canonical) ?? [];
      list.push(lookupKey);
      keyToInputKeys.set(canonical, list);
    }

    const collection = await getMediaCollection();
    const docs = await collection
      .find({ canonicalKey: { $in: [...keyToInputKeys.keys()] } })
      .toArray();

    const uploaded: Record<string, StoredMediaRecord> = {};
    for (const doc of docs) {
      const serialized = await serializeMediaDocument(doc);
      const inputKeys = keyToInputKeys.get(doc.canonicalKey) ?? [];
      for (const k of inputKeys) {
        uploaded[k] = serialized;
      }
    }

    return NextResponse.json(
      { configured: true, uploaded },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.warn("MEDIA CHECK ERROR:", error);
    return NextResponse.json(
      { configured: false, uploaded: {} },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}
