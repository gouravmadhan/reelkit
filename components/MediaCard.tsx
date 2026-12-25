"use client";

import { useState } from "react";
import R2UploadActions from "@/components/R2UploadActions";
import {
  buildDownloadEndpoint,
  fetchFile,
  mediaUrlOf,
  saveBlob,
  type MediaItem,
} from "@/lib/media";
import { formatBytes, type StoredMediaRecord } from "@/lib/media-types";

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
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const mediaUrl = mediaUrlOf(item);
  if (!mediaUrl) return null;

  const isVideo = item.type === "video";
  const hasThumb = isVideo && Boolean(item.thumbnail);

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
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnail || mediaUrl}
            alt={`Instagram photo ${index + 1}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-contain"
          />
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
    </article>
  );
}
