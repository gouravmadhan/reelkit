import { Collection, Db, MongoClient, ObjectId } from "mongodb";
import type {
  MediaContentCategory,
  MediaSourcePlatform,
  StoredMediaType,
} from "@/lib/media-types";

export interface MediaDocument {
  _id?: ObjectId;
  canonicalKey: string;
  r2Key: string;
  r2Url: string;
  mediaType: StoredMediaType;
  originalFilename: string;
  format: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: Date;
  postCode: string | null;
  username: string | null;
  caption: string | null;
  sourcePlatform?: MediaSourcePlatform | null;
  contentCategory?: MediaContentCategory | null;
  originalMediaUrl?: string | null;
  width: number | null;
  height: number | null;
  itemIndex: number | null;
}

export interface SnapchatHistoryDocument {
  _id?: ObjectId;
  username: string;
  usernameLower: string;
  updatedAt: Date;
}

const COLLECTION_NAME = "media_items";
const SNAPCHAT_HISTORY_COLLECTION_NAME = "snapchat_history";

interface MongoGlobalCache {
  clientPromise?: Promise<MongoClient>;
  initializationPromise?: Promise<void>;
  snapchatHistoryInitializationPromise?: Promise<void>;
}

const globalForMongo = globalThis as unknown as {
  __reelkitMongo?: MongoGlobalCache;
};

function getCache(): MongoGlobalCache {
  if (!globalForMongo.__reelkitMongo) {
    globalForMongo.__reelkitMongo = {};
  }
  return globalForMongo.__reelkitMongo;
}

export function isMongoConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

function getMongoUri(): string {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error("MongoDB is not configured. Set MONGODB_URI in your environment.");
  }
  return uri;
}

function getDbName(): string {
  return process.env.MONGODB_DB_NAME?.trim() || "reelkit";
}

export async function getMongoDb(): Promise<Db> {
  const cache = getCache();
  if (!cache.clientPromise) {
    const client = new MongoClient(getMongoUri(), {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 8_000,
    });
    cache.clientPromise = client.connect().catch((err) => {
      cache.clientPromise = undefined;
      throw err;
    });
  }
  const client = await cache.clientPromise;
  return client.db(getDbName());
}

export async function getMediaCollection(): Promise<Collection<MediaDocument>> {
  const db = await getMongoDb();
  const collection = db.collection<MediaDocument>(COLLECTION_NAME);
  const cache = getCache();

  if (!cache.initializationPromise) {
    cache.initializationPromise = Promise.all([
      collection.createIndex({ canonicalKey: 1 }, { unique: true }),
      collection.createIndex({ uploadedAt: -1 }),
      collection.createIndex({ mediaType: 1, uploadedAt: -1 }),
      collection.createIndex({ sourcePlatform: 1, contentCategory: 1, uploadedAt: -1 }),
      collection.createIndex({ postCode: 1 }),
      collection.updateMany(
        {
          $or: [
            { originalUrl: { $exists: true } },
            { sourceUrl: { $exists: true } },
          ],
        },
        { $unset: { originalUrl: "", sourceUrl: "" } }
      ),
    ])
      .then(() => undefined)
      .catch((err) => {
        cache.initializationPromise = undefined;
        throw err;
      });
  }

  await cache.initializationPromise;
  return collection;
}

export async function getSnapchatHistoryCollection(): Promise<
  Collection<SnapchatHistoryDocument>
> {
  const db = await getMongoDb();
  const collection = db.collection<SnapchatHistoryDocument>(
    SNAPCHAT_HISTORY_COLLECTION_NAME
  );
  const cache = getCache();

  if (!cache.snapchatHistoryInitializationPromise) {
    cache.snapchatHistoryInitializationPromise = collection
      .createIndex({ usernameLower: 1 }, { unique: true })
      .then(() => undefined)
      .catch((err) => {
        cache.snapchatHistoryInitializationPromise = undefined;
        throw err;
      });
  }

  await cache.snapchatHistoryInitializationPromise;
  return collection;
}
