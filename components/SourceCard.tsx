"use client";

import { useState } from "react";
import R2UploadActions from "@/components/R2UploadActions";
import { fetchVerified, saveBlob } from "@/lib/media";
import type { StoredMediaRecord } from "@/lib/media-types";
import type { SourceItem, Version } from "@/lib/pagesource";

type Busy = "video" | "image" | null;

const sizeLabel = (v: Version, k: number) =>
  v.width && v.height
    ? `${v.width}×${v.height}${k === 0 ? " (highest)" : ""}`
    : v.height
      ? `${v.height}p${k === 0 ? " (highest)" : ""}`
      : `Option ${k + 1}`;

export default function SourceCard({
  item,
  number,
  total,
  stem,
  postCode,
  username,
  sourceUrl,
  video,
  image,
  videoPick,
  imagePick,
  onPick,
  uploadedMap,
  onUploaded,
  selected,
  onToggleSelected,
  selectionDisabled,
}: {
  item: SourceItem;
  number: number;
  total: number;
  stem: string;
  postCode?: string;
  username?: string;
  sourceUrl?: string;
  video: Version | null;
  image: Version | null;
  videoPick: number;
  imagePick: number;
  onPick: (kind: "v" | "i", index: number) => void;
  uploadedMap: Record<string, StoredMediaRecord>;
  onUploaded: (lookupKey: string, record: StoredMediaRecord) => void;
  selected: boolean;
  onToggleSelected: () => void;
  selectionDisabled: boolean;
}) {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function run(kind: Exclude<Busy, null>) {
    const target = kind === "video" ? video : image;
    if (!target) return;
    setBusy(kind);
    setError("");
    setDone(false);
    try {
      const { blob, ext } = await fetchVerified(target.url, kind === "video", number - 1);
      saveBlob(blob, `${stem}-${number}${kind === "image" && video ? "-thumbnail" : ""}.${ext}`);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const previewImage = image?.url;

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper">
      <div className="relative aspect-[4/5] w-full shrink-0 overflow-hidden bg-black/40">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelected}
          aria-label={`Select ${video ? "video" : "photo"} ${number}`}
          disabled={selectionDisabled}
          className="absolute left-3 top-14 z-10 h-5 w-5 cursor-pointer accent-accent disabled:cursor-not-allowed"
        />
        {video ? (
          <video
            key={video.url}
            src={video.url}
            poster={previewImage}
            controls
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
          />
        ) : previewImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewImage}
            alt={`Instagram item ${number}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted">Preview unavailable</div>
        )}
        <span className="absolute left-2 top-2 rounded-md bg-ink px-2 py-1 text-xs font-medium text-paper">
          {video ? "Video" : "Photo"}
          {total > 1 ? ` ${number}/${total}` : ""}
        </span>
      </div>

      <div className="mt-auto flex flex-col gap-2 p-3">
        <div className="flex min-h-[4.5rem] flex-col gap-2">
          {video && item.videos.length > 1 ? (
            <label className="flex items-center justify-between gap-2 text-xs text-muted">
              Video quality
              <select
                value={videoPick}
                onChange={(e) => onPick("v", Number(e.target.value))}
                className="min-w-0 max-w-[60%] rounded-lg border border-line bg-canvas px-2 py-1.5 text-sm text-ink"
              >
                {item.videos.map((x, k) => (
                  <option key={x.url} value={k}>
                    {sizeLabel(x, k)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {image && item.images.length > 1 ? (
            <label className="flex items-center justify-between gap-2 text-xs text-muted">
              {video ? "Thumbnail quality" : "Photo quality"}
              <select
                value={imagePick}
                onChange={(e) => onPick("i", Number(e.target.value))}
                className="min-w-0 max-w-[60%] rounded-lg border border-line bg-canvas px-2 py-1.5 text-sm text-ink"
              >
                {item.images.map((x, k) => (
                  <option key={x.url} value={k}>
                    {sizeLabel(x, k)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {item.mentions.length > 0 && (
            <p className="truncate text-xs text-muted">
              Tagged:{" "}
              {item.mentions.map((t, k) => (
                <span key={t.username}>
                  {k > 0 ? ", " : ""}
                  <a
                    href={`https://www.instagram.com/${t.username}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent underline underline-offset-2 hover:text-accent-strong"
                  >
                    @{t.username}
                  </a>
                </span>
              ))}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          {video ? (
            <>
              <button
                type="button"
                onClick={() => run("video")}
                disabled={busy !== null}
                className="btn-primary min-w-0 flex-1"
              >
                {busy === "video" ? "Downloading…" : "Download video"}
              </button>
              {image && (
                <button
                  type="button"
                  onClick={() => run("image")}
                  disabled={busy !== null}
                  className="btn-secondary shrink-0"
                >
                  {busy === "image" ? "Saving…" : "Thumbnail"}
                </button>
              )}
            </>
          ) : image ? (
            <button
              type="button"
              onClick={() => run("image")}
              disabled={busy !== null}
              className="btn-primary min-w-0 flex-1"
            >
              {busy === "image" ? "Downloading…" : "Download photo"}
            </button>
          ) : null}
        </div>

        {(video || image) && (
          <R2UploadActions
            primary={
              video
                ? {
                    mediaUrl: video.url,
                    mediaType: "video",
                    filename: `${stem}-${number}.mp4`,
                    sourceUrl,
                    index: number - 1,
                    postCode,
                    username,
                    width: video.width,
                    height: video.height,
                    sourcePlatform: "instagram",
                  }
                : {
                    mediaUrl: image!.url,
                    mediaType: "image",
                    filename: `${stem}-${number}.jpg`,
                    sourceUrl,
                    index: number - 1,
                    postCode,
                    username,
                    width: image!.width,
                    height: image!.height,
                    sourcePlatform: "instagram",
                  }
            }
            thumbnail={
              video && image
                ? {
                    mediaUrl: image.url,
                    mediaType: "thumbnail",
                    filename: `${stem}-${number}-thumbnail.jpg`,
                    sourceUrl,
                    index: number - 1,
                    postCode,
                    username,
                    width: image.width,
                    height: image.height,
                    sourcePlatform: "instagram",
                  }
                : null
            }
            uploadedMap={uploadedMap}
            onUploaded={onUploaded}
          />
        )}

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
