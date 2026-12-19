import type { Filter, Sort } from "mongodb";
import { ObjectId } from "mongodb";
import { NextResponse } from "next/server";
import { serializeMediaDocument } from "@/lib/media-serializer";
import type {
  MediaContentCategory,
  MediaSourcePlatform,
  StoredMediaType,
} from "@/lib/media-types";
import { getMediaCollection, isMongoConfigured, type MediaDocument } from "@/lib/mongodb";
import { deleteObjectsFromR2, getR2ConfigStatus } from "@/lib/r2";

export const runtime = "nodejs";

const VALID_FILTERS = new Set(["all", "image", "video", "thumbnail"]);
const VALID_SOURCES = new Set(["all", "instagram", "snapchat"]);
const VALID_CATEGORIES = new Set([
  "all",
  "posts",
  "current-stories",
  "stories",
  "spotlight",
  "other",
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildFilters(searchParams: URLSearchParams) {
  const typeParam = (searchParams.get("type") || "all").toLowerCase();
  const typeFilter = VALID_FILTERS.has(typeParam) ? typeParam : "all";
  const sourceParam = (searchParams.get("source") || "all").toLowerCase();
  const sourceFilter = VALID_SOURCES.has(sourceParam) ? sourceParam : "all";
  const categoryParam = (searchParams.get("category") || "all").toLowerCase();
  const categoryFilter = VALID_CATEGORIES.has(categoryParam) ? categoryParam : "all";
  const query = (searchParams.get("q") || "").trim().slice(0, 120);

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
      { sourcePlatform: regex },
      { contentCategory: regex },
    ];
  }

  const baseFilter: Filter<MediaDocument> = {
    ...searchFilter,
    ...(sourceFilter !== "all"
      ? { sourcePlatform: sourceFilter as MediaSourcePlatform }
      : {}),
    ...(categoryFilter !== "all"
      ? { contentCategory: categoryFilter as MediaContentCategory }
      : {}),
  };
  const fullFilter: Filter<MediaDocument> = {
    ...baseFilter,
    ...(typeFilter !== "all" ? { mediaType: typeFilter as StoredMediaType } : {}),
  };

  return { typeFilter, searchFilter, baseFilter, fullFilter };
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
    const { baseFilter, fullFilter } = buildFilters(searchParams);
    const sortParam = searchParams.get("sort") || "newest";
    const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(
      60,
      Math.max(1, Number.parseInt(searchParams.get("limit") || "24", 10) || 24)
    );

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
          { $match: baseFilter },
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

export async function DELETE(request: Request) {
  try {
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

    const { searchParams } = new URL(request.url);
    const rawIds = searchParams.get("ids");
    let deleteFilter: Filter<MediaDocument>;
    if (rawIds !== null) {
      const ids = rawIds.split(",");
      if (
        ids.length === 0 ||
        ids.length > 100 ||
        ids.some((id) => !/^[a-f\d]{24}$/i.test(id))
      ) {
        return NextResponse.json(
          { error: "Select between 1 and 100 valid media items." },
          { status: 400 }
        );
      }
      deleteFilter = {
        _id: { $in: [...new Set(ids)].map((id) => new ObjectId(id)) },
      };
    } else {
      deleteFilter = buildFilters(searchParams).fullFilter;
    }

    const collection = await getMediaCollection();
    const docs = await collection
      .find(deleteFilter, { projection: { _id: 1, r2Key: 1 } })
      .toArray();

    if (!docs.length) {
      return NextResponse.json(
        { success: true, deletedCount: 0, failedCount: 0, deletedIds: [] },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    const keys = docs.map((doc) => doc.r2Key);
    const { deletedKeys, failedKeys } = await deleteObjectsFromR2(keys);

    const deletedKeySet = new Set(deletedKeys);
    const idsToDelete = docs
      .filter((doc) => doc._id && deletedKeySet.has(doc.r2Key))
      .map((doc) => doc._id!);

    let deletedCount = 0;
    if (idsToDelete.length) {
      const dbResult = await collection.deleteMany({
        _id: { $in: idsToDelete },
      });
      deletedCount = dbResult.deletedCount;
    }

    if (failedKeys.length > 0 && deletedCount === 0) {
      return NextResponse.json(
        { error: "Failed to delete media objects from Cloudflare R2." },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        deletedCount,
        failedCount: failedKeys.length,
        deletedIds: idsToDelete.map((id) => id.toHexString()),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("MEDIA BULK DELETE ERROR:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete media from Cloudflare R2 and MongoDB.",
      },
      { status: 500 }
    );
  }
}
