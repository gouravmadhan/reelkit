"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { StoredMediaRecord, UploadMediaRequest } from "@/lib/media-types";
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
  const primaryStored = Boolean(uploadedMap[primaryKey]);

  const thumbKey = thumbnail ? uploadLookupKey("thumbnail", thumbnail.mediaUrl) : "";
  const thumbStored = Boolean(thumbnail && uploadedMap[thumbKey]);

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
      setStatusMessage(
        result.alreadyUploaded
          ? `${label} is already stored in R2.`
          : `${label} uploaded to Cloudflare R2.`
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

  const primaryLabel = uploading.primary
    ? "Uploading…"
    : primaryStored
      ? primary.mediaType === "video"
        ? "Video in R2"
        : "Image in R2"
      : primary.mediaType === "video"
        ? "Upload Video to R2"
        : "Upload Image to R2";

  const thumbLabel = uploading.thumbnail
    ? "Uploading…"
    : thumbStored
      ? "Thumbnail in R2"
      : "Upload Thumbnail to R2";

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

      {(errorMessage || statusMessage) && (
        <div aria-live="polite">
          {errorMessage && (
            <p role="alert" className="text-xs leading-5 text-danger">
              {errorMessage}
            </p>
          )}
          {statusMessage && !errorMessage && (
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
        </div>
      )}
    </div>
  );
}
