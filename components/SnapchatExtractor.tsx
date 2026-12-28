"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import BulkR2UploadBar, { type BulkUploadItem } from "@/components/BulkR2UploadBar";
import R2UploadActions from "@/components/R2UploadActions";
import { fetchVerified, saveBlob } from "@/lib/media";
import { checkUploadedMedia } from "@/lib/r2-client";
import type {
  MediaContentCategory,
  StoredMediaRecord,
  StoredMediaType,
} from "@/lib/media-types";
import type {
  SnapchatExtractionResult,
  SnapchatMediaItem,
} from "@/lib/snapchat";

type MediaFilter = "all" | "image" | "video";
type DownloadKind = "media" | "thumbnail" | null;

const HISTORY_KEY = "reelkit.snapchat-history";
const MAX_HISTORY_ENTRIES = 20;
const CATEGORY_LABELS: Record<MediaContentCategory, string> = {
  posts: "Posts",
  "current-stories": "Current Stories",
  stories: "Stories",
  spotlight: "Spotlight",
  other: "Other",
};

function snapchatMediaKey(item: SnapchatMediaItem): string {
  return `${item.category}:${item.mediaUrl}`;
}

function historyUsername(value: unknown): string | null {
  let username: unknown = value;
  if (typeof value === "object" && value !== null && "result" in value) {
    const result = value.result;
    username =
      typeof result === "object" && result !== null && "username" in result
        ? result.username
        : null;
  }
  if (typeof username !== "string") return null;

  const normalized = username.trim().replace(/^@/, "");
  return /^[A-Za-z0-9._-]{1,64}$/.test(normalized) ? normalized : null;
}

function uniqueHistoryUsernames(values: unknown[]): string[] {
  const seen = new Set<string>();
  const usernames: string[] = [];

  for (const value of values) {
    const username = historyUsername(value);
    if (!username || seen.has(username.toLowerCase())) continue;
    seen.add(username.toLowerCase());
    usernames.push(username);
    if (usernames.length === MAX_HISTORY_ENTRIES) break;
  }
  return usernames;
}

function SnapchatMediaCard({
  item,
  index,
  result,
  uploadedMap,
  onUploaded,
  selected,
  onToggleSelected,
  selectionDisabled,
}: {
  item: SnapchatMediaItem;
  index: number;
  result: SnapchatExtractionResult;
  uploadedMap: Record<string, StoredMediaRecord>;
  onUploaded: (key: string, record: StoredMediaRecord) => void;
  selected: boolean;
  onToggleSelected: () => void;
  selectionDisabled: boolean;
}) {
  const [downloading, setDownloading] = useState<DownloadKind>(null);
  const [downloadError, setDownloadError] = useState("");
  const [downloadDone, setDownloadDone] = useState(false);
  const extension = item.encodingFormat?.split("/").pop()?.replace(/[^a-z0-9]/gi, "") ||
    (item.mediaType === "video" ? "mp4" : "jpg");
  const stem = `${result.username}-${item.id}`.replace(/[^A-Za-z0-9._-]+/g, "_");
  const mediaType: StoredMediaType = item.mediaType;
  const thumbnail =
    item.thumbnailUrl && item.thumbnailUrl !== item.mediaUrl
      ? {
          mediaUrl: item.thumbnailUrl,
          mediaType: "thumbnail" as const,
          filename: `${stem}-thumbnail.jpg`,
          sourceUrl: result.profileUrl,
          index,
          username: result.username,
          caption: item.description || undefined,
          sourcePlatform: "snapchat" as const,
          contentCategory: item.category,
        }
      : null;

  async function download(kind: Exclude<DownloadKind, null>) {
    const isThumbnail = kind === "thumbnail";
    const mediaUrl = isThumbnail ? item.thumbnailUrl : item.mediaUrl;
    if (!mediaUrl) return;

    setDownloading(kind);
    setDownloadError("");
    setDownloadDone(false);
    try {
      const { blob, ext } = await fetchVerified(
        mediaUrl,
        !isThumbnail && item.mediaType === "video",
        index,
        undefined,
        "extract this Snapchat profile again"
      );
      saveBlob(blob, isThumbnail ? `${stem}-thumbnail.${ext}` : `${stem}.${ext}`);
      setDownloadDone(true);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Download failed. Please try again.");
    } finally {
      setDownloading(null);
    }
  }

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper">
      <div className="relative aspect-[4/5] w-full shrink-0 overflow-hidden bg-black/40">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelected}
          aria-label={`Select ${item.mediaType} ${item.title}`}
          disabled={selectionDisabled}
          className="absolute left-3 top-14 z-10 h-5 w-5 cursor-pointer accent-accent disabled:cursor-not-allowed"
        />
        {item.mediaType === "video" ? (
          <video
            src={item.mediaUrl}
            poster={item.thumbnailUrl || undefined}
            controls
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.mediaUrl}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-contain"
          />
        )}
        <span className="absolute left-2 top-2 rounded-md bg-ink px-2 py-1 text-xs font-medium text-paper">
          {item.mediaType === "video" ? "Video" : "Image"}
        </span>
        <span className="absolute right-2 top-2 rounded-md bg-canvas/85 px-2 py-1 text-xs font-medium text-ink">
          {CATEGORY_LABELS[item.category]}
        </span>
      </div>

      <div className="mt-auto flex flex-col gap-2 p-3">
        <div className="min-h-16">
          <h3 className="line-clamp-2 text-sm font-semibold text-ink">{item.title}</h3>
          <p className="mt-1 text-xs text-muted">
            {CATEGORY_LABELS[item.category]} · {item.mediaType === "video" ? "Video" : "Image"}
            {item.createdAt ? ` · ${new Date(item.createdAt).toLocaleDateString()}` : ""}
            {item.durationMs ? ` · ${Math.round(item.durationMs / 1000)}s` : ""}
          </p>
          {item.description && (
            <p className="mt-1 line-clamp-2 text-xs text-muted/90">{item.description}</p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void download("media")}
            disabled={downloading !== null}
            className="btn-primary min-w-0 flex-1"
          >
            {downloading === "media"
              ? "Downloading…"
              : `Download ${item.mediaType === "video" ? "video" : "photo"}`}
          </button>
          {item.thumbnailUrl && item.thumbnailUrl !== item.mediaUrl && (
            <button
              type="button"
              onClick={() => void download("thumbnail")}
              disabled={downloading !== null}
              className="btn-secondary shrink-0"
            >
              {downloading === "thumbnail" ? "Saving…" : "Thumbnail"}
            </button>
          )}
        </div>

        <R2UploadActions
          primary={{
            mediaUrl: item.mediaUrl,
            mediaType,
            filename: `${stem}.${extension}`,
            sourceUrl: result.profileUrl,
            index,
            username: result.username,
            caption: item.description || undefined,
            sourcePlatform: "snapchat",
            contentCategory: item.category,
          }}
          thumbnail={thumbnail}
          uploadedMap={uploadedMap}
          onUploaded={onUploaded}
        />

        <div className="min-h-5" aria-live="polite">
          {downloadError && (
            <p role="alert" className="text-sm leading-5 text-danger">
              {downloadError}
            </p>
          )}
          {downloadDone && !downloadError && (
            <p role="status" className="text-sm leading-5 text-ok">
              Saved to your device.
            </p>
          )}
        </div>
      </div>
    </article>
  );
}

export default function SnapchatExtractor() {
  const [input, setInput] = useState("");
  const [result, setResult] = useState<SnapchatExtractionResult | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<MediaContentCategory>("current-stories");
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [uploadedMap, setUploadedMap] = useState<Record<string, StoredMediaRecord>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkUploading, setBulkUploading] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/snapchat/history", { cache: "no-store" });
        const data = (await response.json().catch(() => null)) as {
          usernames?: unknown;
          error?: string;
        } | null;
        if (!response.ok || !Array.isArray(data?.usernames)) {
          throw new Error(data?.error || "Could not load Snapchat history from MongoDB.");
        }

        const savedUsernames = uniqueHistoryUsernames(data.usernames);
        if (active) setHistory(savedUsernames);

        const legacyValue = window.localStorage.getItem(HISTORY_KEY);
        if (legacyValue) {
          const legacyData: unknown = JSON.parse(legacyValue);
          const legacyUsernames = Array.isArray(legacyData)
            ? uniqueHistoryUsernames(legacyData)
            : [];
          if (legacyUsernames.length) {
            const migrationResponse = await fetch("/api/snapchat/history", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                usernames: [...legacyUsernames, ...savedUsernames],
              }),
            });
            const migrationData = (await migrationResponse.json().catch(() => null)) as {
              usernames?: unknown;
              error?: string;
            } | null;
            if (!migrationResponse.ok || !Array.isArray(migrationData?.usernames)) {
              throw new Error(
                migrationData?.error || "Could not migrate Snapchat history to MongoDB."
              );
            }
            if (active) setHistory(uniqueHistoryUsernames(migrationData.usernames));
          }
          window.localStorage.removeItem(HISTORY_KEY);
        }
        if (active) setHistoryError("");
      } catch (error) {
        if (active) {
          setHistoryError(
            error instanceof Error
              ? error.message
              : "Snapchat history could not be loaded or migrated to MongoDB."
          );
        }
      } finally {
        if (active) setHistoryLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function saveHistoryUsernames(username: string) {
    try {
      const response = await fetch("/api/snapchat/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const data = (await response.json().catch(() => null)) as {
        usernames?: unknown;
        error?: string;
      } | null;
      if (!response.ok || !Array.isArray(data?.usernames)) {
        throw new Error(data?.error || "Could not save Snapchat history to MongoDB.");
      }
      setHistory(uniqueHistoryUsernames(data.usernames));
      setHistoryError("");
    } catch (error) {
      setHistoryError(
        error instanceof Error
          ? error.message
          : "Snapchat username could not be saved to MongoDB."
      );
    }
  }

  async function removeHistory(username?: string) {
    try {
      const response = await fetch("/api/snapchat/history", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(username ? { username } : { all: true }),
      });
      const data = (await response.json().catch(() => null)) as {
        usernames?: unknown;
        error?: string;
      } | null;
      if (!response.ok || !Array.isArray(data?.usernames)) {
        throw new Error(data?.error || "Could not update Snapchat history in MongoDB.");
      }
      setHistory(uniqueHistoryUsernames(data.usernames));
      setHistoryError("");
      return true;
    } catch (error) {
      setHistoryError(
        error instanceof Error
          ? error.message
          : "Could not update Snapchat history in MongoDB."
      );
      return false;
    }
  }

  useEffect(() => {
    if (!result?.items.length) return;
    const checkList: Array<{ mediaUrl: string; mediaType: StoredMediaType }> = [];
    for (const item of result.items) {
      checkList.push({ mediaUrl: item.mediaUrl, mediaType: item.mediaType });
      if (item.thumbnailUrl) {
        checkList.push({ mediaUrl: item.thumbnailUrl, mediaType: "thumbnail" });
      }
    }
    let active = true;
    void checkUploadedMedia(checkList).then((found) => {
      if (active && Object.keys(found).length) {
        setUploadedMap((previous) => ({ ...previous, ...found }));
      }
    });
    return () => {
      active = false;
    };
  }, [result]);

  const categoryItems = useMemo(
    () => result?.items.filter((item) => item.category === activeCategory) ?? [],
    [result, activeCategory]
  );
  const visibleItems = categoryItems.filter((item) => filter === "all" || item.mediaType === filter);
  const bulkItems: BulkUploadItem[] = result ? result.items.map((item, index): BulkUploadItem => {
    const extension = item.encodingFormat?.split("/").pop()?.replace(/[^a-z0-9]/gi, "") ||
      (item.mediaType === "video" ? "mp4" : "jpg");
    const filename = `${result.username}-${item.id}.${extension}`.replace(/[^A-Za-z0-9._-]+/g, "_");
    return {
      id: snapchatMediaKey(item),
      label: filename,
      target: {
        mediaUrl: item.mediaUrl,
        mediaType: item.mediaType,
        filename,
        sourceUrl: result.profileUrl,
        index,
        username: result!.username,
        caption: item.description || undefined,
        sourcePlatform: "snapchat",
        contentCategory: item.category,
      },
    };
  }) : [];
  const selectedItems = bulkItems.filter((item) => selectedIds.has(item.id));
  const visibleIds = new Set(visibleItems.map(snapchatMediaKey));
  const visibleBulkItems = bulkItems.filter((item) => visibleIds.has(item.id));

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

  const categories: MediaContentCategory[] = [
    "posts",
    "current-stories",
    "stories",
    "spotlight",
    "other",
  ];

  async function extractUsername(username: string, addToHistory: boolean) {
    if (loading) return;
    setError("");
    setNote("");
    setResult(null);
    setSelectedIds(new Set());
    setUploadedMap({});
    setLoading(true);

    try {
      const response = await fetch("/api/snapchat/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: username }),
        cache: "no-store",
      });
      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
        result?: SnapchatExtractionResult;
        error?: string;
      } | null;
      if (!response.ok || !data?.result) {
        throw new Error(data?.error || "Snapchat profile extraction failed.");
      }

      const extracted = data.result;
      setInput(extracted.username);
      setResult(extracted);
      setSelectedIds(new Set());
      setActiveCategory("current-stories");
      setFilter("all");
      setNote(
        extracted.items.length
          ? `Found ${extracted.items.length} media item${extracted.items.length === 1 ? "" : "s"} for @${extracted.username}.`
          : `Profile found, but Snapchat exposed no downloadable media for @${extracted.username}.`
      );
      if (addToHistory) {
        await saveHistoryUsernames(extracted.username);
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not reach Snapchat. Check your connection and try again."
      );
    } finally {
      setLoading(false);
    }
  }

  function extractProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void extractUsername(input, true);
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setInput(text.trim());
    } catch {
      // Clipboard permission denied; the user can paste manually.
    }
  }

  function handleClear() {
    setInput("");
    setResult(null);
    setSelectedIds(new Set());
    setUploadedMap({});
    setError("");
    setNote("");
  }

  function loadHistory(username: string) {
    setInput(username);
    window.scrollTo({ top: 0, behavior: "smooth" });
    void extractUsername(username, false);
  }

  async function deleteHistoryEntry(username: string) {
    await removeHistory(username);
  }

  async function confirmDeleteHistory() {
    if (await removeHistory()) setConfirmDeleteAll(false);
  }

  const filters: Array<{ id: MediaFilter; label: string }> = [
    { id: "all", label: "All" },
    { id: "image", label: "Images" },
    { id: "video", label: "Videos" },
  ];
  const historyQuery = historySearch.trim().replace(/^@/, "").toLowerCase();
  const filteredHistory = history
    .filter((username) => username.toLowerCase().includes(historyQuery))
    .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }));

  return (
    <div className="w-full">
      <form
        onSubmit={extractProfile}
        className="rounded-2xl border border-line bg-paper p-4 sm:p-5"
      >
        <h2 className="font-display text-xl text-ink">Extract a Snapchat profile</h2>
        <p className="mt-1 text-sm text-muted">
          Enter a username, snapchat.com/add/username link, or Snapchat short link.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <label htmlFor="snapchat-profile" className="sr-only">
            Snapchat username or profile URL
          </label>
          <div className="relative min-w-0 flex-1">
            <input
              id="snapchat-profile"
              type="text"
              inputMode="url"
              autoComplete="off"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Username, https://snapchat.com/add/username, or https://snapchat.com/t/…"
              disabled={loading}
              className="h-14 w-full rounded-xl border border-line bg-canvas px-4 pr-20 text-base text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            <button
              type="button"
              onClick={input ? handleClear : handlePaste}
              disabled={loading}
              aria-label={input ? "Clear Snapchat input and results" : "Paste Snapchat link"}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-3 py-2 text-sm font-medium text-accent hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent"
            >
              {input ? "Clear" : "Paste"}
            </button>
          </div>
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="btn-primary h-14 px-8 text-base sm:min-w-36"
          >
            {loading ? "Extracting…" : "Extract profile"}
          </button>
        </div>
        {loading && (
          <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent" />
            Fetching Snapchat profile and media…
          </p>
        )}
      </form>

      <div aria-live="polite" className="mt-4 min-h-6">
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}
        {!error && note && <p role="status" className="text-sm text-ok">{note}</p>}
        {historyError && <p role="status" className="mt-1 text-xs text-muted">{historyError}</p>}
      </div>

      {result && (
        <section className="mt-6" aria-label="Snapchat extraction results">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-paper p-4">
            {result.profile.avatarUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.profile.avatarUrl}
                alt=""
                className="h-14 w-14 rounded-full object-cover"
                referrerPolicy="no-referrer"
              />
            )}
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-display text-2xl text-ink">{result.profile.displayName}</h2>
              <p className="text-sm text-muted">@{result.username}{result.profile.address ? ` · ${result.profile.address}` : ""}</p>
              {result.profile.description && (
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{result.profile.description}</p>
              )}
              {result.profile.followerCount !== null && (
                <p className="mt-1 text-xs text-muted">
                  {result.profile.followerCount.toLocaleString()} followers
                </p>
              )}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2 border-b border-line pb-3" role="tablist" aria-label="Snapchat content category">
            {categories.map((category) => {
              const count = result.items.filter((item) => item.category === category).length;
              return (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === category}
                  onClick={() => setActiveCategory(category)}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold ${
                    activeCategory === category
                      ? "bg-accent text-canvas"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {CATEGORY_LABELS[category]} <span className="opacity-70">({count})</span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={`${CATEGORY_LABELS[activeCategory]} media filter`}>
            {filters.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={filter === option.id}
                onClick={() => setFilter(option.id)}
                className={`rounded-full border px-4 py-2 text-sm font-medium ${
                  filter === option.id
                    ? "border-accent bg-accent/15 text-ink"
                    : "border-line text-muted hover:text-ink"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          {visibleItems.length ? (
            <div className="mt-4 grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((item) => (
                <SnapchatMediaCard
                  key={snapchatMediaKey(item)}
                  item={item}
                  index={result.items.indexOf(item)}
                  result={result}
                  selected={selectedIds.has(snapchatMediaKey(item))}
                  onToggleSelected={() => toggleSelected(snapchatMediaKey(item))}
                  selectionDisabled={bulkUploading}
                  uploadedMap={uploadedMap}
                  onUploaded={(key, record) =>
                    setUploadedMap((previous) => ({ ...previous, [key]: record }))
                  }
                />
              ))}
            </div>
          ) : (
            <p className="mt-5 rounded-xl border border-line bg-paper p-6 text-center text-sm text-muted">
              No {filter === "all" ? "media" : `${filter === "image" ? "images" : "videos"}`} found in {CATEGORY_LABELS[activeCategory]}.
            </p>
          )}
          <BulkR2UploadBar
            visibleItems={visibleBulkItems}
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

      <section className="mt-8 rounded-2xl border border-line bg-paper p-4 sm:p-5" aria-label="Snapchat extraction history">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl text-ink">Snapchat history</h2>
            <p className="mt-1 text-xs text-muted">
              Usernames only, saved in MongoDB. Select one to fetch fresh media; removing history never deletes uploaded R2 media.
            </p>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(true)}
              disabled={loading}
              className="rounded-lg border border-danger/40 px-3 py-2 text-sm font-medium text-danger hover:bg-danger/10"
            >
              Delete all
            </button>
          )}
        </div>

        {confirmDeleteAll && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirm delete Snapchat history"
            className="mt-4 flex flex-col gap-3 rounded-xl border border-danger/40 bg-danger/10 p-3.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-ink">
              Delete all {history.length} Snapchat history entries? Uploaded media in Cloudflare R2 will not be affected.
            </p>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={confirmDeleteHistory} disabled={loading} className="rounded-lg bg-danger px-4 py-2 text-xs font-semibold text-canvas sm:text-sm">
                Delete history
              </button>
              <button type="button" onClick={() => setConfirmDeleteAll(false)} className="rounded-lg border border-line bg-paper px-3 py-2 text-xs font-medium text-ink">
                Cancel
              </button>
            </div>
          </div>
        )}

        {historyLoading ? (
          <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted">
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent"
            />
            Loading Snapchat history…
          </p>
        ) : history.length ? (
          <>
            <label htmlFor="snapchat-history-search" className="sr-only">
              Search Snapchat history
            </label>
            <input
              id="snapchat-history-search"
              type="search"
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
              placeholder="Search usernames…"
              className="mt-4 h-11 w-full rounded-xl border border-line bg-canvas px-4 text-sm text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            {filteredHistory.length ? (
              <ul className="mt-2 divide-y divide-line">
                {filteredHistory.map((username) => (
                  <li key={username.toLowerCase()} className="flex items-center gap-2 py-2">
                    <button
                      type="button"
                      onClick={() => loadHistory(username)}
                      disabled={loading}
                      className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left hover:bg-canvas/70 focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <span className="block truncate text-sm font-semibold text-ink">@{username}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteHistoryEntry(username)}
                      disabled={loading}
                      aria-label={`Delete history entry for ${username}`}
                      title="Delete this history entry"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg text-muted hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-muted">
                No Snapchat history entries match “{historySearch.trim()}”.
              </p>
            )}
          </>
        ) : !historyError ? (
          <p className="mt-4 text-sm text-muted">Your Snapchat extraction history will appear here.</p>
        ) : null}
      </section>
    </div>
  );
}
