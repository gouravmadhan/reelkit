import type { StoredMediaRecord } from "@/lib/media-types";
import type { MediaDocument } from "@/lib/mongodb";
import { createPresignedR2Url, getR2ConfigStatus } from "@/lib/r2";

export async function serializeMediaDocument(
  doc: MediaDocument
): Promise<StoredMediaRecord> {
  const id = doc._id ? doc._id.toString() : "";
  const r2Status = getR2ConfigStatus();

  let previewUrl = `/api/media/${id}/file`;
  if (r2Status.configured) {
    if (r2Status.hasPublicUrl) {
      previewUrl = doc.r2Url;
    } else {
      try {
        previewUrl = await createPresignedR2Url(doc.r2Key, {
          expiresInSeconds: 3600,
          inlineMimeType: doc.mimeType,
        });
      } catch {
        previewUrl = `/api/media/${id}/file`;
      }
    }
  }

  return {
    id,
    canonicalKey: doc.canonicalKey,
    r2Key: doc.r2Key,
    r2Url: doc.r2Url,
    mediaType: doc.mediaType,
    originalFilename: doc.originalFilename,
    format: doc.format,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    uploadedAt: doc.uploadedAt.toISOString(),
    postCode: doc.postCode,
    username: doc.username,
    caption: doc.caption,
    sourcePlatform: doc.sourcePlatform ?? null,
    contentCategory: doc.contentCategory ?? null,
    width: doc.width,
    height: doc.height,
    itemIndex: doc.itemIndex,
    previewUrl,
    downloadUrl: `/api/media/${id}/file?download=1`,
  };
}
