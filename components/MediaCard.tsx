"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import R2UploadActions from "@/components/R2UploadActions";
import {
  buildDownloadEndpoint,
  fetchFile,
  mediaUrlOf,
  saveBlob,
  type MediaItem,
} from "@/lib/media";
import { formatBytes, type StoredMediaRecord } from "@/lib/media-types";
import { SessionExpiredError, uploadLookupKey, uploadMediaToR2 } from "@/lib/r2-client";

type Busy = "media" | "thumbnail" | null;

export default function MediaCard({
  item,
  index,
  total,
  stem,
  postCode,
  uploadedMap,
  onUploaded,
  selected,
  onToggleSelected,
  selectionDisabled,
}: {
  item: MediaItem;
  index: number;
  total: number;
  stem: string;
  postCode?: string;
  uploadedMap: Record<string, StoredMediaRecord>;
  onUploaded: (lookupKey: string, record: StoredMediaRecord) => void;
  selected: boolean;
  onToggleSelected: () => void;
  selectionDisabled: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [previewingThumbnail, setPreviewingThumbnail] = useState(false);
  const [thumbnailUploading, setThumbnailUploading] = useState(false);
  const [thumbnailUploadError, setThumbnailUploadError] = useState("");

  useEffect(() => {
    if (!previewingThumbnail) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewingThumbnail(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewingThumbnail]);

  const mediaUrl = mediaUrlOf(item);
  if (!mediaUrl) return null;

  const isVideo = item.type === "video";
  const hasThumb = isVideo && Boolean(item.thumbnail);
  const thumbnailKey = item.thumbnail
    ? uploadLookupKey("thumbnail", item.thumbnail)
    : "";
  const thumbnailUploaded = Boolean(thumbnailKey && uploadedMap[thumbnailKey]);

  async function uploadThumbnail() {
    if (!item.thumbnail || thumbnailUploading || thumbnailUploaded) return;
    setThumbnailUploading(true);
    setThumbnailUploadError("");
    try {
      const result = await uploadMediaToR2({
        mediaUrl: item.thumbnail,
        mediaType: "thumbnail",
        sourceUrl: item.source_url,
        index,
        filename: `${stem}-${index + 1}-thumbnail.jpg`,
        postCode,
        caption: item.caption,
        sourcePlatform: "instagram",
      });
      onUploaded(uploadLookupKey("thumbnail", item.thumbnail), result.item);
    } catch (uploadError) {
      if (uploadError instanceof SessionExpiredError) {
        router.replace("/login");
        router.refresh();
        return;
      }
      setThumbnailUploadError(
        uploadError instanceof Error
          ? uploadError.message
          : "Upload to R2 failed. Please try again."
      );
    } finally {
      setThumbnailUploading(false);
    }
  }

  async function run(kind: Exclude<Busy, null>) {
    setBusy(kind);
    setError("");
    setDone(false);
    try {
      if (kind === "thumbnail") {
        const endpoint = buildDownloadEndpoint(item.thumbnail!, index, undefined, "thumbnail", stem);
        const { blob, filename } = await fetchFile(endpoint, `${stem}-${index + 1}-thumbnail.jpg`);
        saveBlob(blob, filename);
      } else {
        const endpoint = buildDownloadEndpoint(mediaUrl!, index, item.source_url, undefined, stem);
        const { blob, filename } = await fetchFile(
          endpoint,
          `${stem}-${index + 1}.${isVideo ? "mp4" : "jpg"}`
        );
        saveBlob(blob, filename);
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper">
      <div className="relative aspect-[4/5] w-full shrink-0 overflow-hidden bg-black/40">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelected}
          aria-label={`Select ${isVideo ? "video" : "photo"} ${index + 1}`}
          disabled={selectionDisabled}
          className="absolute left-3 top-14 z-10 h-5 w-5 cursor-pointer accent-accent disabled:cursor-not-allowed"
        />
        {isVideo ? (
          <video
            src={mediaUrl}
            poster={item.thumbnail || undefined}
            controls
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
          />
        ) : (
          <button
            type="button"
            onClick={onToggleSelected}
            disabled={selectionDisabled}
            aria-label={`${selected ? "Deselect" : "Select"} photo ${index + 1}`}
            aria-pressed={selected}
            className="h-full w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.thumbnail || mediaUrl}
              alt={`Instagram photo ${index + 1}`}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          </button>
        )}
        <span className="absolute left-2 top-2 rounded-md bg-ink px-2 py-1 text-xs font-medium text-paper">
          {isVideo ? "Video" : "Photo"}
          {total > 1 ? ` ${index + 1}/${total}` : ""}
        </span>
      </div>

      <div className="mt-auto flex flex-col gap-2 p-3">
        <p className="h-4 truncate text-xs leading-4 text-muted">
          {[
            item.width && item.height ? `${item.width} × ${item.height}` : "",
            item.filesize_bytes ? formatBytes(item.filesize_bytes) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => run("media")}
            disabled={busy !== null}
            className="btn-primary min-w-0 flex-1"
          >
            {busy === "media" ? "Downloading…" : isVideo ? "Download video" : "Download photo"}
          </button>
          {hasThumb && (
            <button
              type="button"
              onClick={() => run("thumbnail")}
              disabled={busy !== null}
              className="btn-secondary shrink-0"
            >
              {busy === "thumbnail" ? "Saving…" : "Thumbnail"}
            </button>
          )}
        </div>
        {hasThumb && (
          <button
            type="button"
            onClick={() => setPreviewingThumbnail(true)}
            className="btn-secondary w-full"
          >
            Preview thumbnail
          </button>
        )}

        <R2UploadActions
          primary={{
            mediaUrl,
            mediaType: isVideo ? "video" : "image",
            filename: `${stem}-${index + 1}.${isVideo ? "mp4" : "jpg"}`,
            sourceUrl: item.source_url,
            index,
            postCode,
            caption: item.caption,
            sourcePlatform: "instagram",
            width: item.width,
            height: item.height,
          }}
          thumbnail={
            hasThumb && item.thumbnail
              ? {
                  mediaUrl: item.thumbnail,
                  mediaType: "thumbnail",
                  filename: `${stem}-${index + 1}-thumbnail.jpg`,
                  sourceUrl: item.source_url,
                  index,
                  postCode,
                  caption: item.caption,
                  sourcePlatform: "instagram",
                }
              : null
          }
          uploadedMap={uploadedMap}
          onUploaded={onUploaded}
        />

        <div className="min-h-5" aria-live="polite">
          {error && (
            <p role="alert" className="text-sm leading-5 text-danger">
              {error}
            </p>
          )}
          {done && !error && (
            <p role="status" className="text-sm leading-5 text-ok">
              Saved to your device.
            </p>
          )}
        </div>
      </div>
      {previewingThumbnail && item.thumbnail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview thumbnail for video ${index + 1}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewingThumbnail(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-paper"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <p className="truncate text-sm font-semibold text-ink">
                Video thumbnail {total > 1 ? `${index + 1}/${total}` : ""}
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void uploadThumbnail()}
                  disabled={thumbnailUploading || thumbnailUploaded}
                  aria-label={
                    thumbnailUploading
                      ? "Uploading thumbnail to Cloudflare R2"
                      : thumbnailUploaded
                        ? "Thumbnail already uploaded to Cloudflare R2"
                        : "Upload thumbnail to Cloudflare R2"
                  }
                  title={
                    thumbnailUploading
                      ? "Uploading to Cloudflare R2"
                      : thumbnailUploaded
                        ? "Thumbnail in R2"
                        : "Upload thumbnail to R2"
                  }
                  className={`btn-secondary flex h-9 w-9 items-center justify-center p-0 ${
                    thumbnailUploaded
                      ? "border-ok/40 bg-ok/10 text-ok opacity-100! cursor-default!"
                      : ""
                  }`}
                >
                  {thumbnailUploaded ? (
                    "✓"
                  ) : (
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      className={`h-5 w-5 ${thumbnailUploading ? "animate-pulse" : ""}`}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 15V3m0 0L7 8m5-5 5 5M4 16v4h16v-4"
                      />
                    </svg>
                  )}
                </button>
                <a
                  href={item.thumbnail}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary min-h-9 px-3 text-xs sm:text-sm"
                >
                  Open tab
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewingThumbnail(false)}
                  className="btn-secondary min-h-9 px-3 text-xs sm:text-sm"
                >
                  Close
                </button>
              </div>
            </div>
            {thumbnailUploadError && (
              <p role="alert" className="border-b border-line px-4 py-2 text-sm text-danger">
                {thumbnailUploadError}
              </p>
            )}
            <div className="flex flex-1 items-center justify-center overflow-auto bg-black/60 p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.thumbnail}
                alt={`Instagram video thumbnail ${index + 1}`}
                referrerPolicy="no-referrer"
                className="max-h-[72vh] w-auto max-w-full rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
