import type { Filter, Sort } from "mongodb";
import { NextResponse } from "next/server";
import { serializeMediaDocument } from "@/lib/media-serializer";
import type { StoredMediaType } from "@/lib/media-types";
import { getMediaCollection, isMongoConfigured, type MediaDocument } from "@/lib/mongodb";
import { getR2ConfigStatus } from "@/lib/r2";

export const runtime = "nodejs";

const VALID_FILTERS = new Set(["all", "image", "video", "thumbnail"]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(request: Request) {
  try {
    const r2Status = getR2ConfigStatus();
    if (!isMongoConfigured()) {
      return NextResponse.json(
        {
          configured: false,
          r2Configured: r2Status.configured,
          items: [],
          total: 0,
          counts: { all: 0, image: 0, video: 0, thumbnail: 0 },
          page: 1,
          limit: 24,
          error: "MongoDB is not configured. Set MONGODB_URI to enable the Media Library.",
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { searchParams } = new URL(request.url);
    const typeParam = (searchParams.get("type") || "all").toLowerCase();
    const typeFilter = VALID_FILTERS.has(typeParam) ? typeParam : "all";
    const query = (searchParams.get("q") || "").trim().slice(0, 120);
    const sortParam = searchParams.get("sort") || "newest";
    const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(
      60,
      Math.max(1, Number.parseInt(searchParams.get("limit") || "24", 10) || 24)
    );

    const searchFilter: Filter<MediaDocument> = {};
    if (query) {
      const regex = new RegExp(escapeRegex(query), "i");
      searchFilter.$or = [
        { originalFilename: regex },
        { username: regex },
        { postCode: regex },
        { caption: regex },
        { mimeType: regex },
        { format: regex },
        { sourceUrl: regex },
      ];
    }

    const fullFilter: Filter<MediaDocument> = {
      ...searchFilter,
      ...(typeFilter !== "all" ? { mediaType: typeFilter as StoredMediaType } : {}),
    };

    const sort: Sort =
      sortParam === "oldest"
        ? { uploadedAt: 1 }
        : sortParam === "largest"
          ? { fileSize: -1, uploadedAt: -1 }
          : { uploadedAt: -1 };

    const collection = await getMediaCollection();

    const [docs, total, groupedCounts] = await Promise.all([
      collection
        .find(fullFilter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(fullFilter),
      collection
        .aggregate<{ _id: StoredMediaType; count: number }>([
          { $match: searchFilter },
          { $group: { _id: "$mediaType", count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    const counts = { all: 0, image: 0, video: 0, thumbnail: 0 };
    for (const entry of groupedCounts) {
      if (entry._id === "image" || entry._id === "video" || entry._id === "thumbnail") {
        counts[entry._id] = entry.count;
        counts.all += entry.count;
      }
    }

    const items = await Promise.all(docs.map((doc) => serializeMediaDocument(doc)));

    return NextResponse.json(
      {
        configured: true,
        r2Configured: r2Status.configured,
        items,
        total,
        counts,
        page,
        limit,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("MEDIA LIST ERROR:", error);
    return NextResponse.json(
      {
        configured: true,
        r2Configured: getR2ConfigStatus().configured,
        items: [],
        total: 0,
        counts: { all: 0, image: 0, video: 0, thumbnail: 0 },
        page: 1,
        limit: 24,
        error: "Could not load media library from MongoDB.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
