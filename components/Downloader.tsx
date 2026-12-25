"use client";

import JSZip from "jszip";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import BulkR2UploadBar, { type BulkUploadItem } from "@/components/BulkR2UploadBar";
import MediaCard from "@/components/MediaCard";
import { stemFromUrl } from "@/lib/filename";
import {
  buildDownloadEndpoint,
  fetchFile,
  mediaUrlOf,
  saveBlob,
  type MediaItem,
} from "@/lib/media";
import { extractPostCodeFromUrl, type StoredMediaRecord, type StoredMediaType } from "@/lib/media-types";
import { checkUploadedMedia } from "@/lib/r2-client";

const STAGES = [
  "Connecting to Instagram…",
  "Finding the media…",
  "Almost ready…",
];

const REQUEST_TIMEOUT_MS = 30_000;
const ZIP_LIMIT = 20;

export default function Downloader({
  url,
  onUrlChange,
  onUseSource,
}: {
  url: string;
  onUrlChange: (value: string) => void;
  onUseSource: () => void;
}) {
  const router = useRouter();
  const setUrl = onUrlChange;
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState(0);
  const [zipping, setZipping] = useState(false);
  const [stem, setStem] = useState("reelkit");
  const [postCode, setPostCode] = useState<string | undefined>(undefined);
  const [uploadedMap, setUploadedMap] = useState<Record<string, StoredMediaRecord>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkUploading, setBulkUploading] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const a = window.setTimeout(() => setStage(1), 2500);
    const b = window.setTimeout(() => setStage(2), 8000);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [loading]);

  async function handleFetch() {
    setError("");
    setSuccess("");
    setMedia([]);
    setSelectedIds(new Set());

    const trimmed = url.trim();
    if (!trimmed) {
      setError("Paste an Instagram post or Reel link first.");
      return;
    }

    setStage(0);
    setLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
        cache: "no-store",
        signal: controller.signal,
      });
      if (response.status === 401) {
        router.replace("/login");
        router.refresh();
        return;
      }

      const data = await response.json();

      if (!response.ok) {
        setError(data?.error || "Something went wrong. Please try again.");
        return;
      }

      const results: MediaItem[] = Array.isArray(data?.media) ? data.media : [];
      if (!results.length) {
        setError("No downloadable media was found in that post.");
        return;
      }

      const resolvedSource = typeof data?.meta?.resolvedUrl === "string" ? data.meta.resolvedUrl : trimmed;
      setStem(stemFromUrl(resolvedSource));
      setPostCode(extractPostCodeFromUrl(resolvedSource) || undefined);
      setUploadedMap({});
      setMedia(results);

      const checkList: Array<{ mediaUrl: string; mediaType: StoredMediaType }> = [];
      for (const entry of results) {
        const u = mediaUrlOf(entry);
        if (u) {
          checkList.push({
            mediaUrl: u,
            mediaType: entry.type === "video" ? "video" : "image",
          });
        }
        if (entry.type === "video" && entry.thumbnail) {
          checkList.push({ mediaUrl: entry.thumbnail, mediaType: "thumbnail" });
        }
      }
      void checkUploadedMedia(checkList).then((found) => {
        if (Object.keys(found).length) {
          setUploadedMap((prev) => ({ ...prev, ...found }));
        }
      });
      const ms = data?.meta?.durationMs;
      const took = typeof ms === "number" && ms >= 1000 ? ` in ${(ms / 1000).toFixed(1)}s` : "";
      const resolved =
        typeof data?.meta?.resolvedUrl === "string" ? ` Share link resolved to ${data.meta.resolvedUrl}` : "";
      setSuccess(
        (results.length > 1 ? `Found ${results.length} items${took}.` : `Found 1 item${took}.`) + resolved
      );
    } catch (err) {
      setError(
        err instanceof DOMException && err.name === "AbortError"
          ? "Instagram took too long to respond. Try again with a public post or Reel."
          : "Couldn't reach the server. Check your connection and try again."
      );
    } finally {
      window.clearTimeout(timeout);
      setLoading(false);
    }
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrl(text.trim());
    } catch {
      // Clipboard permission denied; the user can paste manually.
    }
  }

  function handleClear() {
    setUrl("");
    setMedia([]);
    setSelectedIds(new Set());
    setUploadedMap({});
    setPostCode(undefined);
    setError("");
    setSuccess("");
  }

  const bulkItems: BulkUploadItem[] = media.flatMap((item, index) => {
    const mediaUrl = mediaUrlOf(item);
    if (!mediaUrl) return [];
    const mediaType = item.type === "video" ? "video" : "image";
    const filename = `${stem}-${index + 1}.${mediaType === "video" ? "mp4" : "jpg"}`;
    const sourceUrl = item.source_url || url;
    const username = sourceUrl.match(/instagram\.com\/([\w.]+)\/(?:p|reel|reels|tv)\//i)?.[1];
    return [
      {
        id: String(index),
        label: filename,
        target: {
          mediaUrl,
          mediaType,
          filename,
          sourceUrl,
          index,
          postCode,
          username,
          caption: item.caption,
          sourcePlatform: "instagram",
          contentCategory: "posts",
          width: item.width,
          height: item.height,
        },
      },
    ];
  });
  const selectedItems = bulkItems.filter((item) => selectedIds.has(item.id));

  function toggleSelected(id: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleVisibleSelection(ids: string[], selected: boolean) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      ids.forEach((id) => (selected ? next.add(id) : next.delete(id)));
      return next;
    });
  }

  async function downloadAll() {
    setZipping(true);
    setError("");
    try {
      if (media.length > ZIP_LIMIT) {
        throw new Error("This carousel is too large for one ZIP. Download the items individually.");
      }
      const zip = new JSZip();
      for (let index = 0; index < media.length; index++) {
        const item = media[index];
        const mediaUrl = mediaUrlOf(item);
        if (!mediaUrl) continue;
        const { blob, filename } = await fetchFile(
          buildDownloadEndpoint(mediaUrl, index, item.source_url, undefined, stem),
          `${stem}-${index + 1}.${item.type === "video" ? "mp4" : "jpg"}`
        );
        zip.file(filename, blob);
      }
      const archive = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 },
      });
      saveBlob(archive, `${stem}-media.zip`);
      setSuccess("ZIP saved to your device.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the ZIP.");
    } finally {
      setZipping(false);
    }
  }

  const caption = media.find((item) => item.caption)?.caption;

  return (
    <div className="w-full">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!loading) handleFetch();
        }}
        className="rounded-2xl border border-line bg-paper p-2 shadow-sm"
      >
        <label htmlFor="ig-url" className="sr-only">
          Instagram link
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <input
              id="ig-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.instagram.com/reel/…"
              disabled={loading}
              className="h-14 w-full rounded-xl bg-transparent px-4 pr-20 text-base text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            <button
              type="button"
              onClick={url ? handleClear : handlePaste}
              disabled={loading}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-3 py-2 text-sm font-medium text-accent hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent"
            >
              {url ? "Clear" : "Paste"}
            </button>
          </div>
          <button type="submit" disabled={loading} className="btn-primary h-14 px-8 text-base sm:min-w-36">
            {loading ? "Fetching…" : "Fetch media"}
          </button>
        </div>
      </form>

      <div aria-live="polite" className="mt-4 min-h-6">
        {loading && (
          <div>
            <p className="text-sm text-muted">{STAGES[stage]}</p>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-line">
              <div className="h-full w-1/3 animate-[slide_1.2s_ease-in-out_infinite] rounded-full bg-accent" />
            </div>
          </div>
        )}
        {!loading && error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
            <button
              type="button"
              onClick={onUseSource}
              className="ml-2 font-semibold underline underline-offset-2"
            >
              Try pasting the page source instead
            </button>
          </p>
        )}
        {!loading && !error && success && (
          <p role="status" className="text-sm text-ok">
            {success}
          </p>
        )}
      </div>

      {media.length > 0 && !loading && (
        <section className="mt-6" aria-label="Results">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-2xl text-ink">
              {media.length > 1 ? `${media.length} items` : "Your media"}
            </h2>
            {media.length > 1 && (
              <button type="button" onClick={downloadAll} disabled={zipping} className="btn-secondary">
                {zipping ? "Building ZIP…" : `Download all (${media.length}) as ZIP`}
              </button>
            )}
          </div>

          {caption && (
            <p className="mt-3 max-w-prose whitespace-pre-wrap text-sm leading-6 text-muted">{caption}</p>
          )}

          <div className="mt-5 grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {media.map((item, index) => (
              <MediaCard
                key={`${mediaUrlOf(item) || "media"}-${index}`}
                item={item}
                index={index}
                total={media.length}
                stem={stem}
                postCode={postCode}
                selected={selectedIds.has(String(index))}
                onToggleSelected={() => toggleSelected(String(index))}
                selectionDisabled={bulkUploading}
                uploadedMap={uploadedMap}
                onUploaded={(key, record) =>
                  setUploadedMap((prev) => ({ ...prev, [key]: record }))
                }
              />
            ))}
          </div>
          <BulkR2UploadBar
            visibleItems={bulkItems}
            selectedItems={selectedItems}
            selectedIds={selectedIds}
            uploadedMap={uploadedMap}
            onToggleVisibleSelection={toggleVisibleSelection}
            onClearSelection={() => setSelectedIds(new Set())}
            onUploaded={(key, record) =>
              setUploadedMap((previous) => ({ ...previous, [key]: record }))
            }
            onUploadingChange={setBulkUploading}
          />
        </section>
      )}
    </div>
  );
}
