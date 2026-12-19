"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  formatBytes,
  type MediaContentCategory,
  type MediaSourcePlatform,
  type StoredMediaRecord,
  type UploadMediaRequest,
} from "@/lib/media-types";
import { SessionExpiredError, uploadLookupKey, uploadMediaToR2 } from "@/lib/r2-client";

export interface R2UploadTarget {
  mediaUrl: string;
  mediaType: "image" | "video" | "thumbnail";
  filename: string;
  sourceUrl?: string;
  index: number;
  postCode?: string;
  username?: string;
  caption?: string;
  sourcePlatform?: MediaSourcePlatform;
  contentCategory?: MediaContentCategory;
  width?: number;
  height?: number;
}

export default function R2UploadActions({
  primary,
  thumbnail,
  uploadedMap,
  onUploaded,
}: {
  primary: R2UploadTarget;
  thumbnail?: R2UploadTarget | null;
  uploadedMap: Record<string, StoredMediaRecord>;
  onUploaded: (lookupKey: string, record: StoredMediaRecord) => void;
}) {
  const router = useRouter();
  const [uploading, setUploading] = useState<{ primary: boolean; thumbnail: boolean }>({
    primary: false,
    thumbnail: false,
  });
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const primaryKey = uploadLookupKey(primary.mediaType, primary.mediaUrl);
  const primaryRecord = uploadedMap[primaryKey];
  const primaryStored = Boolean(primaryRecord);

  const thumbKey = thumbnail ? uploadLookupKey("thumbnail", thumbnail.mediaUrl) : "";
  const thumbRecord = thumbnail ? uploadedMap[thumbKey] : undefined;
  const thumbStored = Boolean(thumbRecord);

  async function handleUpload(slot: "primary" | "thumbnail", target: R2UploadTarget) {
    setUploading((prev) => ({ ...prev, [slot]: true }));
    setErrorMessage("");
    setStatusMessage("");

    const payload: UploadMediaRequest = {
      mediaUrl: target.mediaUrl,
      mediaType: target.mediaType,
      sourceUrl: target.sourceUrl,
      index: target.index,
      filename: target.filename,
      postCode: target.postCode,
      username: target.username,
      caption: target.caption,
      sourcePlatform: target.sourcePlatform,
      contentCategory: target.contentCategory,
      width: target.width,
      height: target.height,
    };

    try {
      const result = await uploadMediaToR2(payload);
      const key = uploadLookupKey(target.mediaType, target.mediaUrl);
      onUploaded(key, result.item);

      const label =
        target.mediaType === "video"
          ? "Video"
          : target.mediaType === "thumbnail"
            ? "Thumbnail"
            : "Image";
      const sizeText =
        result.item.fileSize > 0
          ? ` (${formatBytes(result.item.fileSize)} · ${result.item.format.toUpperCase()})`
          : "";
      setStatusMessage(
        result.alreadyUploaded
          ? `${label} is already stored in R2${sizeText}.`
          : `${label} uploaded to Cloudflare R2${sizeText}.`
      );
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        router.replace("/login");
        router.refresh();
        return;
      }
      setErrorMessage(
        err instanceof Error ? err.message : "Upload to R2 failed. Please try again."
      );
    } finally {
      setUploading((prev) => ({ ...prev, [slot]: false }));
    }
  }

  const primarySizeTag =
    primaryRecord && primaryRecord.fileSize > 0
      ? ` (${formatBytes(primaryRecord.fileSize)})`
      : "";
  const thumbSizeTag =
    thumbRecord && thumbRecord.fileSize > 0
      ? ` (${formatBytes(thumbRecord.fileSize)})`
      : "";

  const primaryLabel = uploading.primary
    ? "Uploading…"
    : primaryStored
      ? `${primary.mediaType === "video" ? "Video" : "Image"} in R2${primarySizeTag}`
      : primary.mediaType === "video"
        ? "Upload Video to R2"
        : "Upload Image to R2";

  const thumbLabel = uploading.thumbnail
    ? "Uploading…"
    : thumbStored
      ? `Thumbnail in R2${thumbSizeTag}`
      : "Upload Thumbnail to R2";

  const storedSummaryParts = [
    primaryRecord
      ? `${primary.mediaType === "video" ? "Video" : "Image"}: ${formatBytes(primaryRecord.fileSize)} ${primaryRecord.format.toUpperCase()}`
      : "",
    thumbRecord
      ? `Thumbnail: ${formatBytes(thumbRecord.fileSize)} ${thumbRecord.format.toUpperCase()}`
      : "",
  ].filter(Boolean);

  const isBusy = uploading.primary || uploading.thumbnail;

  return (
    <div className="flex flex-col gap-2 border-t border-line/70 pt-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => handleUpload("primary", primary)}
          disabled={uploading.primary || primaryStored}
          aria-label={primaryLabel}
          className={`btn-secondary min-w-0 flex-1 px-3 text-xs sm:text-sm ${
            primaryStored
              ? "border-ok/40 bg-ok/10 text-ok opacity-100! cursor-default!"
              : ""
          }`}
        >
          {primaryStored ? "✓ " : ""}
          {primaryLabel}
        </button>

        {thumbnail && (
          <button
            type="button"
            onClick={() => handleUpload("thumbnail", thumbnail)}
            disabled={uploading.thumbnail || thumbStored}
            aria-label={thumbLabel}
            className={`btn-secondary shrink-0 px-3 text-xs sm:text-sm ${
              thumbStored
                ? "border-ok/40 bg-ok/10 text-ok opacity-100! cursor-default!"
                : ""
            }`}
          >
            {thumbStored ? "✓ " : ""}
            {thumbLabel}
          </button>
        )}
      </div>

      {isBusy && (
        <div className="h-1 overflow-hidden rounded-full bg-line" aria-label="Uploading to Cloudflare R2">
          <div className="h-full w-1/3 animate-[slide_1.2s_ease-in-out_infinite] rounded-full bg-accent" />
        </div>
      )}

      {(errorMessage || statusMessage || storedSummaryParts.length > 0) && (
        <div aria-live="polite" className="flex flex-col gap-0.5">
          {errorMessage && (
            <p role="alert" className="text-xs leading-5 text-danger">
              {errorMessage}
            </p>
          )}
          {!errorMessage && statusMessage && (
            <p role="status" className="text-xs leading-5 text-ok">
              {statusMessage}{" "}
              <Link
                href="/library"
                className="font-semibold underline underline-offset-2 hover:text-ink"
              >
                View Library
              </Link>
            </p>
          )}
          {!errorMessage && !statusMessage && storedSummaryParts.length > 0 && (
            <p className="text-xs leading-5 text-ok">
              Stored in R2 ({storedSummaryParts.join(" · ")}){" "}
              <Link
                href="/library"
                className="font-semibold underline underline-offset-2 hover:text-ink"
              >
                View Library
              </Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
