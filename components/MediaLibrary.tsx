"use client";

import JSZip from "jszip";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BULK_DOWNLOAD_GAP_MS,
  downloadSequentially,
  saveBlob,
} from "@/lib/media";
import {
  formatBytes,
  mediaTypeLabel,
  type MediaContentCategory,
  type MediaLibraryResponse,
  type MediaSourcePlatform,
  type StoredMediaRecord,
  type StoredMediaType,
} from "@/lib/media-types";

type TypeFilter = "all" | StoredMediaType;
type SourceFilter = "all" | MediaSourcePlatform;
type CategoryFilter = "all" | MediaContentCategory;
type SortOption = "newest" | "oldest" | "largest";

const CATEGORY_LABELS: Record<MediaContentCategory, string> = {
  posts: "Posts",
  "current-stories": "Current Stories",
  stories: "Stories",
  spotlight: "Spotlight",
  other: "Other",
};

const PAGE_SIZE = 20;
const VIDEO_EXTENSIONS = new Set(["avi", "m4v", "mov", "mp4", "webm"]);
const IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "heif",
  "jpg",
  "jpeg",
  "png",
  "tif",
  "tiff",
  "webp",
]);

function getFileMediaType(file: File): "image" | "video" | null {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";

  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension && VIDEO_EXTENSIONS.has(extension)) return "video";
  if (extension && IMAGE_EXTENSIONS.has(extension)) return "image";
  return null;
}

export default function MediaLibrary() {
  const router = useRouter();
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [items, setItems] = useState<StoredMediaRecord[]>([]);
  const [counts, setCounts] = useState({ all: 0, image: 0, video: 0, thumbnail: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [sort, setSort] = useState<SortOption>("newest");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [configured, setConfigured] = useState(true);
  const [r2Configured, setR2Configured] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedItems, setSelectedItems] = useState<StoredMediaRecord[]>([]);
  const [downloadingSelected, setDownloadingSelected] = useState(false);
  const [downloadingSequential, setDownloadingSequential] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState("");
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [previewItem, setPreviewItem] = useState<StoredMediaRecord | null>(null);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");

  // Debounce search input slightly to avoid redundant API requests while typing.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchInput.trim();
      setSearchQuery((prev) => {
        if (prev !== next) {
          setConfirmDeleteAll(false);
          setLoading(true);
          setPage(1);
        }
        return next;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();

    const params = new URLSearchParams({
      type: typeFilter,
      source: sourceFilter,
      category: categoryFilter,
      sort,
      page: String(page),
      limit: String(PAGE_SIZE),
    });
    if (searchQuery) params.set("q", searchQuery);

    fetch(`/api/media?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/login?next=/library");
          router.refresh();
          return;
        }
        const data = (await response.json()) as MediaLibraryResponse;
        if (controller.signal.aborted) return;

        setConfigured(data.configured !== false);
        setR2Configured(data.r2Configured !== false);

        if (!response.ok) {
          setError(data?.error || "Failed to load Media Library.");
          setItems([]);
          return;
        }

        setError(data.error && !data.configured ? data.error : "");
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(typeof data.total === "number" ? data.total : 0);
        setCounts(data.counts || { all: 0, image: 0, video: 0, thumbnail: 0 });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Could not reach the server to load your Media Library.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [typeFilter, sourceFilter, categoryFilter, sort, page, searchQuery, refreshTick, router]);

  const triggerReload = useCallback(() => {
    setError("");
    setLoading(true);
    setRefreshTick((t) => t + 1);
  }, []);

  function refreshIfPageEmptied(remainingCount: number, nextTotal: number) {
    if (remainingCount > 0 || nextTotal === 0) return;

    const nextPage = Math.min(page, Math.max(1, Math.ceil(nextTotal / PAGE_SIZE)));
    setLoading(true);
    if (nextPage === page) {
      triggerReload();
    } else {
      setPage(nextPage);
    }
  }

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!previewItem) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreviewItem(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewItem]);

  async function handleDelete(item: StoredMediaRecord) {
    setDeletingId(item.id);
    setError("");
    setStatusNote("");
    try {
      const response = await fetch(`/api/media/${item.id}`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (response.status === 401) {
        router.replace("/login?next=/library");
        router.refresh();
        return;
      }
      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
      } | null;

      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Failed to delete media item.");
      }

      const remaining = items.filter((entry) => entry.id !== item.id);
      setConfirmDeleteId(null);
      setSelectedItems((prev) => prev.filter((selected) => selected.id !== item.id));
      if (previewItem?.id === item.id) setPreviewItem(null);
      setItems(remaining);
      setTotal((prev) => Math.max(0, prev - 1));
      setCounts((prev) => ({
        ...prev,
        all: Math.max(0, prev.all - 1),
        [item.mediaType]: Math.max(0, prev[item.mediaType] - 1),
      }));
      setStatusNote(`Deleted "${item.originalFilename}" from Cloudflare R2 and MongoDB.`);
      refreshIfPageEmptied(remaining.length, Math.max(0, total - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete media.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleUploadFiles(files: FileList | null, input: HTMLInputElement) {
    const selectedFiles = Array.from(files || []);
    input.value = "";
    if (!selectedFiles.length) return;

    setUploadingFiles(true);
    setUploadProgress("");
    setError("");
    setStatusNote("");
    let uploadedCount = 0;
    const failures: string[] = [];

    try {
      for (const [index, file] of selectedFiles.entries()) {
        const mediaType = getFileMediaType(file);
        if (!mediaType) {
          failures.push(`${file.name}: unsupported file type.`);
          continue;
        }

        setUploadProgress(`Uploading ${index + 1} of ${selectedFiles.length}: ${file.name}`);
        try {
          const response = await fetch(
            `/api/media/upload-file?filename=${encodeURIComponent(file.name)}`,
            {
              method: "POST",
              headers: {
                "Content-Type": file.type || "application/octet-stream",
                "X-Media-Type": mediaType,
              },
              body: file,
              cache: "no-store",
            }
          );
          if (response.status === 401) {
            router.replace("/login?next=/library");
            router.refresh();
            return;
          }

          const data = (await response.json().catch(() => null)) as {
            success?: boolean;
            error?: string;
          } | null;
          if (!response.ok || !data?.success) {
            throw new Error(data?.error || "Upload failed.");
          }
          uploadedCount += 1;
        } catch (uploadError) {
          failures.push(
            `${file.name}: ${
              uploadError instanceof Error ? uploadError.message : "Upload failed."
            }`
          );
        }
      }

      if (uploadedCount > 0) {
        setTypeFilter("all");
        setSearchInput("");
        setSearchQuery("");
        setPage(1);
        triggerReload();
        setStatusNote(
          `Uploaded ${uploadedCount} file${uploadedCount === 1 ? "" : "s"} to your Media Library.`
        );
      }
      if (failures.length > 0) {
        const shownFailures = failures.slice(0, 5);
        const remainingCount = failures.length - shownFailures.length;
        setError(
          [
            ...(uploadedCount > 0 ? ["Some files could not be uploaded:"] : []),
            ...shownFailures,
            ...(remainingCount > 0 ? [`And ${remainingCount} more upload error(s).`] : []),
          ].join("\n")
        );
      }
    } finally {
      setUploadingFiles(false);
      setUploadProgress("");
    }
  }

  function toggleSelectedItem(item: StoredMediaRecord) {
    setSelectedItems((prev) =>
      prev.some((selected) => selected.id === item.id)
        ? prev.filter((selected) => selected.id !== item.id)
        : [...prev, item]
    );
  }

  function togglePageSelection() {
    const pageIds = new Set(items.map((item) => item.id));
    setSelectedItems((prev) =>
      items.every((item) => prev.some((selected) => selected.id === item.id))
        ? prev.filter((item) => !pageIds.has(item.id))
        : [
            ...prev,
            ...items.filter(
              (item) => !prev.some((selected) => selected.id === item.id)
            ),
          ]
    );
  }

  async function fetchLibraryBlob(
    item: StoredMediaRecord,
    signal?: AbortSignal
  ): Promise<{ blob: Blob; filename: string } | null> {
    const response = await fetch(`${item.downloadUrl}&proxy=1`, {
      cache: "no-store",
      signal,
    });
    if (response.status === 401) {
      router.replace("/login?next=/library");
      router.refresh();
      return null;
    }
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(data?.error || `Failed to download "${item.originalFilename}".`);
    }

    const blob = await response.blob();
    if (!blob.size) {
      throw new Error(`"${item.originalFilename}" downloaded as an empty file.`);
    }

    return { blob, filename: item.originalFilename };
  }

  async function handleDownloadSelected() {
    if (!selectedItems.length || selectedItems.length > 20) return;

    setDownloadingSelected(true);
    setError("");
    setStatusNote("");
    try {
      const zip = new JSZip();
      const usedNames = new Set<string>();

      for (const item of selectedItems) {
        const fetched = await fetchLibraryBlob(item);
        if (!fetched) return;

        const dot = fetched.filename.lastIndexOf(".");
        const base = dot > 0 ? fetched.filename.slice(0, dot) : fetched.filename;
        const extension = dot > 0 ? fetched.filename.slice(dot) : "";
        let filename = fetched.filename;
        let suffix = 1;
        while (usedNames.has(filename.toLowerCase())) {
          filename = `${base} (${suffix})${extension}`;
          suffix += 1;
        }
        usedNames.add(filename.toLowerCase());
        zip.file(filename, fetched.blob, { compression: "STORE" });
      }

      const archive = await zip.generateAsync({
        type: "blob",
        compression: "STORE",
      });
      saveBlob(archive, "reelkit-media.zip");
      setStatusNote(`Downloaded ${selectedItems.length} selected item${selectedItems.length === 1 ? "" : "s"} as a ZIP.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create a ZIP of selected media.");
    } finally {
      setDownloadingSelected(false);
    }
  }

  async function runSequentialDownload(records: StoredMediaRecord[]) {
    if (!records.length) return;

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadingSequential(true);
    setDownloadProgress(`Preparing ${records.length} download${records.length === 1 ? "" : "s"}…`);
    setError("");
    setStatusNote("");

    try {
      const { downloaded, cancelled } = await downloadSequentially(records, {
        gapMs: BULK_DOWNLOAD_GAP_MS,
        signal: controller.signal,
        onProgress: (completed, totalCount, current) => {
          if (completed < totalCount) {
            setDownloadProgress(
              `Downloading ${completed + 1} of ${totalCount}: ${current.originalFilename}`
            );
          } else {
            setDownloadProgress(`Finished downloading ${totalCount} file${totalCount === 1 ? "" : "s"}.`);
          }
        },
        fetchItem: async (item) => {
          const fetched = await fetchLibraryBlob(item, controller.signal);
          if (!fetched) {
            throw new DOMException("Aborted", "AbortError");
          }
          return fetched;
        },
      });

      if (cancelled) {
        setStatusNote(
          `Stopped bulk download after saving ${downloaded} file${downloaded === 1 ? "" : "s"}.`
        );
      } else {
        setStatusNote(
          `Downloaded ${downloaded} file${downloaded === 1 ? "" : "s"} individually.`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed while downloading media files."
      );
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      setDownloadingSequential(false);
      setDownloadProgress("");
    }
  }

  async function handleDownloadAllMatching() {
    if (!total || mediaActionInProgress) return;

    // Fast path: everything in the current filter already fits on the loaded page.
    if (items.length >= total && page === 1) {
      await runSequentialDownload(items);
      return;
    }

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadingSequential(true);
    setDownloadProgress(`Loading list of ${total} items…`);
    setError("");
    setStatusNote("");

    try {
      const allRecords: StoredMediaRecord[] = [];
      let currentPage = 1;
      const batchLimit = 60;

      while (true) {
        const params = new URLSearchParams({
          type: typeFilter,
          source: sourceFilter,
          category: categoryFilter,
          sort,
          page: String(currentPage),
          limit: String(batchLimit),
        });
        if (searchQuery) params.set("q", searchQuery);

        const response = await fetch(`/api/media?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 401) {
          router.replace("/login?next=/library");
          router.refresh();
          return;
        }
        const data = (await response.json()) as MediaLibraryResponse;
        if (!response.ok) {
          throw new Error(data?.error || "Failed to load media list for bulk download.");
        }

        const batch = Array.isArray(data.items) ? data.items : [];
        allRecords.push(...batch);
        if (batch.length < batchLimit || allRecords.length >= (data.total || 0)) {
          break;
        }
        currentPage += 1;
      }

      await runSequentialDownload(allRecords);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatusNote("Bulk download cancelled.");
      } else {
        setError(
          err instanceof Error ? err.message : "Failed to start bulk download."
        );
      }
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      setDownloadingSequential(false);
      setDownloadProgress("");
    }
  }

  async function handleDeleteSelected() {
    if (!selectedItems.length || selectedItems.length > 100) return;

    setDeletingSelected(true);
    setError("");
    setStatusNote("");
    try {
      const ids = selectedItems.map((item) => item.id).join(",");
      const response = await fetch(`/api/media?ids=${encodeURIComponent(ids)}`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (response.status === 401) {
        router.replace("/login?next=/library");
        router.refresh();
        return;
      }

      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
        deletedCount?: number;
        failedCount?: number;
        deletedIds?: string[];
        error?: string;
      } | null;
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Failed to delete selected media.");
      }

      const deletedIds = new Set(data.deletedIds || []);
      const removedRecords = selectedItems.filter((item) => deletedIds.has(item.id));
      const remaining = items.filter((item) => !deletedIds.has(item.id));
      const removedCounts = { image: 0, video: 0, thumbnail: 0 };
      for (const rec of removedRecords) {
        removedCounts[rec.mediaType] += 1;
      }
      const removedTotal = removedRecords.length || (data.deletedCount ?? 0);

      setSelectedItems((prev) => prev.filter((item) => !deletedIds.has(item.id)));
      if (previewItem && deletedIds.has(previewItem.id)) setPreviewItem(null);
      setConfirmDeleteSelected(false);
      setItems(remaining);
      setTotal((prev) => Math.max(0, prev - removedTotal));
      setCounts((prev) => ({
        all: Math.max(0, prev.all - removedTotal),
        image: Math.max(0, prev.image - removedCounts.image),
        video: Math.max(0, prev.video - removedCounts.video),
        thumbnail: Math.max(0, prev.thumbnail - removedCounts.thumbnail),
      }));
      setStatusNote(
        data.failedCount
          ? `Deleted ${data.deletedCount ?? 0} item${data.deletedCount === 1 ? "" : "s"}; ${data.failedCount} could not be deleted from R2.`
          : `Deleted ${data.deletedCount ?? 0} selected item${data.deletedCount === 1 ? "" : "s"} from Cloudflare R2 and MongoDB.`
      );
      refreshIfPageEmptied(remaining.length, Math.max(0, total - removedTotal));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete selected media.");
    } finally {
      setDeletingSelected(false);
    }
  }

  async function handleDeleteAll() {
    setDeletingAll(true);
    setError("");
    setStatusNote("");
    try {
      const params = new URLSearchParams({
        type: typeFilter,
        source: sourceFilter,
        category: categoryFilter,
      });
      if (searchQuery) params.set("q", searchQuery);

      const response = await fetch(`/api/media?${params.toString()}`, {
        method: "DELETE",
        cache: "no-store",
      });
      if (response.status === 401) {
        router.replace("/login?next=/library");
        router.refresh();
        return;
      }
      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
        deletedCount?: number;
        failedCount?: number;
        deletedIds?: string[];
        error?: string;
      } | null;

      if (!response.ok || !data?.success) {
        throw new Error(data?.error || "Failed to delete media items.");
      }

      setConfirmDeleteAll(false);
      setConfirmDeleteId(null);
      setConfirmDeleteSelected(false);
      const deletedIds = new Set(data.deletedIds || []);
      setSelectedItems((prev) => prev.filter((item) => !deletedIds.has(item.id)));
      if (previewItem && deletedIds.has(previewItem.id)) setPreviewItem(null);
      setPage(1);

      const count = data.deletedCount ?? 0;
      const failed = data.failedCount ?? 0;
      setStatusNote(
        failed > 0
          ? `Deleted ${count} item${count === 1 ? "" : "s"}, but ${failed} could not be deleted from R2.`
          : `Deleted ${count} item${count === 1 ? "" : "s"} from Cloudflare R2 and MongoDB.`
      );

      if (
        failed > 0 ||
        searchQuery ||
        sourceFilter !== "all" ||
        categoryFilter !== "all"
      ) {
        triggerReload();
      } else {
        setItems([]);
        setTotal(0);
        if (typeFilter === "all" && !searchQuery) {
          setCounts({ all: 0, image: 0, video: 0, thumbnail: 0 });
        } else if (typeFilter !== "all") {
          setCounts((prev) => ({
            ...prev,
            all: Math.max(0, prev.all - count),
            [typeFilter]: Math.max(0, prev[typeFilter] - count),
          }));
        } else {
          setCounts((prev) => ({
            ...prev,
            all: Math.max(0, prev.all - count),
          }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete all media.");
    } finally {
      setDeletingAll(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageNumbers =
    totalPages <= 10
      ? Array.from({ length: totalPages }, (_, index) => index + 1)
      : [
          1,
          ...(page > 2 ? [page - 1] : []),
          ...(page > 1 && page < totalPages ? [page] : []),
          ...(page < totalPages - 1 ? [page + 1] : []),
          totalPages,
        ].filter((pageNumber, index, pages) => pages.indexOf(pageNumber) === index);

  function goToPage(nextPage: number) {
    const targetPage = Math.min(totalPages, Math.max(1, nextPage));
    if (targetPage === page) return;

    setError("");
    setLoading(true);
    setPage(targetPage);
  }

  const scopeLabel =
    typeFilter === "image"
      ? "images"
      : typeFilter === "video"
        ? "videos"
        : typeFilter === "thumbnail"
          ? "thumbnails"
          : "items";

  const filterTabs: Array<{ id: TypeFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "image", label: "Images", count: counts.image },
    { id: "video", label: "Videos", count: counts.video },
    { id: "thumbnail", label: "Thumbnails", count: counts.thumbnail },
  ];
  const mediaActionInProgress =
    uploadingFiles ||
    downloadingSelected ||
    downloadingSequential ||
    deletingSelected ||
    deletingAll ||
    deletingId !== null;

  return (
    <div className="w-full">
      {(!configured || !r2Configured) && (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-danger/30 bg-danger/10 p-4 text-sm text-ink"
        >
          <p className="font-semibold text-danger">Storage setup incomplete</p>
          <p className="mt-1 text-muted">
            {!configured
              ? "MongoDB is not configured (set MONGODB_URI). "
              : ""}
            {!r2Configured
              ? "Cloudflare R2 credentials are missing (set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY, and CLOUDFLARE_R2_BUCKET_NAME)."
              : ""}
          </p>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-paper p-3 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <label htmlFor="library-search" className="sr-only">
              Search stored media
            </label>
            <input
              id="library-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by filename, @username, post code, caption, or format…"
              className="h-11 w-full rounded-xl border border-line bg-canvas px-4 text-sm text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              accept="image/*,video/*"
              className="hidden"
              onChange={(event) =>
                void handleUploadFiles(event.currentTarget.files, event.currentTarget)
              }
            />
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              disabled={loading || !configured || !r2Configured || mediaActionInProgress}
              className="btn-primary h-11 w-full text-sm disabled:opacity-50 sm:w-auto"
            >
              {uploadingFiles ? "Uploading…" : "Upload photos/videos"}
            </button>

            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
              <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted sm:flex-none sm:text-sm">
                Sort
                <select
                  value={sort}
                  onChange={(e) => {
                    setError("");
                    setLoading(true);
                    setPage(1);
                    setSort(e.target.value as SortOption);
                  }}
                  className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-3 text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:flex-none"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="largest">Largest size</option>
                </select>
              </label>

              <button
                type="button"
                onClick={triggerReload}
                disabled={loading}
                className="btn-secondary h-11 shrink-0 text-sm"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted">
            Source
            <select
              value={sourceFilter}
              onChange={(event) => {
                setConfirmDeleteAll(false);
                setLoading(true);
                setPage(1);
                setSourceFilter(event.target.value as SourceFilter);
              }}
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-3 text-sm text-ink sm:flex-none"
            >
              <option value="all">All sources</option>
              <option value="instagram">Instagram</option>
              <option value="snapchat">Snapchat</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted">
            Category
            <select
              value={categoryFilter}
              onChange={(event) => {
                setConfirmDeleteAll(false);
                setLoading(true);
                setPage(1);
                setCategoryFilter(event.target.value as CategoryFilter);
              }}
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-3 text-sm text-ink sm:flex-none"
            >
              <option value="all">All categories</option>
              <option value="posts">Posts</option>
              <option value="current-stories">Current Stories</option>
              <option value="stories">Stories</option>
              <option value="spotlight">Spotlight</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>

        {(uploadProgress || downloadProgress) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-muted">
              {downloadProgress || uploadProgress}
            </p>
            {downloadingSequential && (
              <button
                type="button"
                onClick={() => downloadAbortRef.current?.abort()}
                className="rounded-lg border border-line bg-canvas px-3 py-1 text-xs font-medium text-ink hover:border-ink"
              >
                Stop download
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {filterTabs.map((tab) => {
            const active = typeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (typeFilter !== tab.id) {
                    setConfirmDeleteAll(false);
                    setError("");
                    setLoading(true);
                    setPage(1);
                    setTypeFilter(tab.id);
                  }
                }}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors ${
                  active
                    ? "border-accent bg-accent/15 text-ink"
                    : "border-line text-muted hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded-full bg-canvas/80 px-2 py-0.5 text-xs text-muted">
                  {tab.count}
                </span>
              </button>
            );
          })}

          {(items.length > 0 || selectedItems.length > 0) && !loading && (
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={togglePageSelection}
                  disabled={mediaActionInProgress}
                  className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-line px-3.5 py-1.5 text-xs font-medium text-ink hover:border-ink disabled:opacity-50 sm:text-sm"
                >
                  {items.every((item) =>
                    selectedItems.some((selected) => selected.id === item.id)
                  )
                    ? "Deselect page"
                    : "Select page"}
                </button>
              )}
              {configured && r2Configured && total > 0 && (
                <button
                  type="button"
                  onClick={() => void handleDownloadAllMatching()}
                  disabled={mediaActionInProgress}
                  className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-accent/20 disabled:opacity-50 sm:text-sm"
                >
                  {downloadingSequential
                    ? "Downloading…"
                    : `Download all${typeFilter !== "all" ? ` ${scopeLabel}` : ""} (${total})`}
                </button>
              )}
              {configured && r2Configured && total > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAll((prev) => !prev)}
                  disabled={mediaActionInProgress}
                  className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-danger/20 disabled:opacity-50 sm:text-sm"
                >
                  Delete all{typeFilter !== "all" ? ` ${scopeLabel}` : ""} ({total})
                </button>
              )}
            </div>
          )}

          {configured && r2Configured && selectedItems.length > 0 && !loading && (
            <div className="flex w-full flex-wrap items-center gap-2">
              <span className="shrink-0 px-1 text-xs text-muted sm:text-sm">
                {selectedItems.length} selected
              </span>
              <button
                type="button"
                onClick={() => void handleDownloadSelected()}
                disabled={mediaActionInProgress || selectedItems.length > 20}
                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-accent/20 disabled:opacity-50 sm:text-sm"
              >
                {downloadingSelected ? "Creating ZIP…" : "Download ZIP"}
              </button>
              <button
                type="button"
                onClick={() => void runSequentialDownload(selectedItems)}
                disabled={mediaActionInProgress}
                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-accent/40 bg-accent/10 px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-accent/20 disabled:opacity-50 sm:text-sm"
              >
                {downloadingSequential ? "Downloading…" : "Download individually"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteSelected((prev) => !prev)}
                disabled={mediaActionInProgress || selectedItems.length > 100}
                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-1.5 text-xs font-semibold text-danger hover:bg-danger/20 disabled:opacity-50 sm:text-sm"
              >
                {deletingSelected ? "Deleting…" : "Delete selected"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedItems([]);
                  setConfirmDeleteSelected(false);
                }}
                disabled={mediaActionInProgress}
                className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-xl border border-line px-3.5 py-1.5 text-xs font-medium text-muted hover:text-ink disabled:opacity-50 sm:text-sm"
              >
                Clear selection
              </button>
            </div>
          )}
        </div>

        {selectedItems.length > 20 && (
          <p className="text-xs text-muted">
            ZIP downloads support up to 20 files; use Download individually for larger selections.
          </p>
        )}
        {selectedItems.length > 100 && (
          <p className="text-xs text-muted">
            Bulk deletion supports up to 100 files. Remove some files from your selection to continue.
          </p>
        )}

        {confirmDeleteSelected && (
          <div
            role="alertdialog"
            aria-label="Confirm delete selected media"
            className="flex flex-col gap-3 rounded-xl border border-danger/40 bg-danger/10 p-3.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-ink">
              Permanently delete <strong className="text-danger">{selectedItems.length} selected item{selectedItems.length === 1 ? "" : "s"}</strong> from Cloudflare R2 and MongoDB?
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={mediaActionInProgress || selectedItems.length > 100}
                onClick={() => void handleDeleteSelected()}
                className="rounded-lg bg-danger px-4 py-2 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-50 sm:text-sm"
              >
                {deletingSelected ? "Deleting…" : "Confirm delete"}
              </button>
              <button
                type="button"
                disabled={mediaActionInProgress}
                onClick={() => setConfirmDeleteSelected(false)}
                className="rounded-lg border border-line bg-paper px-3 py-2 text-xs font-medium text-ink hover:border-ink"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {confirmDeleteAll && (
          <div
            role="alertdialog"
            aria-label="Confirm delete all media"
            className="flex flex-col gap-3 rounded-xl border border-danger/40 bg-danger/10 p-3.5 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-sm text-ink">
              Permanently delete all{" "}
              <strong className="text-danger">
                {total} {total === 1 ? scopeLabel.replace(/s$/, "") : scopeLabel}
              </strong>
              {searchQuery ? ` matching “${searchQuery}”` : ""}
              {sourceFilter !== "all" ? ` from ${sourceFilter}` : ""}
              {categoryFilter !== "all" ? ` in ${categoryFilter}` : ""} from Cloudflare R2 and MongoDB?
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={mediaActionInProgress}
                onClick={() => void handleDeleteAll()}
                className="rounded-lg bg-danger px-4 py-2 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-50 sm:text-sm"
              >
                {deletingAll ? "Deleting all…" : "Confirm delete all"}
              </button>
              <button
                type="button"
                disabled={mediaActionInProgress}
                onClick={() => setConfirmDeleteAll(false)}
                className="rounded-lg border border-line bg-paper px-3 py-2 text-xs font-medium text-ink hover:border-ink sm:text-sm"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <div aria-live="polite" className="mt-4 min-h-6">
        {error && (
          <p role="alert" className="whitespace-pre-line rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}
        {!error && statusNote && (
          <p role="status" className="text-sm text-ok">
            {statusNote}
          </p>
        )}
      </div>

      {loading ? (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-96 animate-pulse rounded-xl border border-line bg-paper/60"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-line bg-paper p-8 text-center">
          <h2 className="font-display text-2xl text-ink">
            {searchQuery || typeFilter !== "all" || sourceFilter !== "all" || categoryFilter !== "all"
              ? "No matching media found"
              : "Your Media Library is empty"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            {searchQuery || typeFilter !== "all" || sourceFilter !== "all" || categoryFilter !== "all"
              ? "Try clearing your search or changing the source, category, or media type filters."
              : "Upload photos and videos from your device, or extract Instagram media and upload it to store it permanently here."}
          </p>
          <div className="mt-5 flex justify-center gap-3">
            {(searchQuery || typeFilter !== "all" || sourceFilter !== "all" || categoryFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setLoading(true);
                  setSearchInput("");
                  setSearchQuery("");
                  setTypeFilter("all");
                  setSourceFilter("all");
                  setCategoryFilter("all");
                  setPage(1);
                }}
                className="btn-secondary"
              >
                Reset filters
              </button>
            )}
            <Link href="/" className="btn-primary">
              Go to Extractor
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => {
              const isVideo = item.mediaType === "video";
              const isSelected = selectedItems.some((selected) => selected.id === item.id);
              const isConfirming = confirmDeleteId === item.id;
              const isDeleting = deletingId === item.id;
              const uploadedDate = new Date(item.uploadedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              });

              return (
                <article
                  key={item.id}
                  className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-paper"
                >
                  <div className="relative aspect-[4/5] w-full shrink-0 overflow-hidden bg-black/40">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectedItem(item)}
                      aria-label={`Select ${item.originalFilename}`}
                      disabled={mediaActionInProgress}
                      className="absolute left-3 top-14 z-10 h-5 w-5 cursor-pointer accent-accent disabled:cursor-not-allowed"
                    />
                    {isVideo ? (
                      <video
                        src={item.previewUrl}
                        controls
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleSelectedItem(item)}
                        disabled={mediaActionInProgress}
                        className="block h-full w-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed"
                        aria-label={`${isSelected ? "Deselect" : "Select"} ${item.originalFilename}`}
                        aria-pressed={isSelected}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={item.previewUrl}
                          alt={item.originalFilename}
                          loading="lazy"
                          className="h-full w-full object-contain"
                        />
                      </button>
                    )}

                    <span className="absolute left-2 top-2 rounded-md bg-ink px-2 py-1 text-xs font-medium text-paper">
                      {mediaTypeLabel(item.mediaType)}
                    </span>
                    <span className="absolute right-2 top-2 rounded-md bg-canvas/85 px-2 py-1 text-xs font-medium uppercase text-ink">
                      {item.format}
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col gap-3 p-3.5">
                    <div className="min-w-0">
                      <h3
                        className="truncate text-sm font-semibold text-ink"
                        title={item.originalFilename}
                      >
                        {item.originalFilename}
                      </h3>
                      <p className="mt-1 text-xs text-muted">
                        {formatBytes(item.fileSize)} · {item.mimeType}
                        {item.width && item.height ? ` · ${item.width} × ${item.height}` : ""}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">Uploaded {uploadedDate}</p>
                      {(item.username || item.postCode) && (
                        <p className="mt-1 truncate text-xs text-muted">
                          {item.username ? `@${item.username}` : ""}
                          {item.username && item.postCode ? " · " : ""}
                          {item.postCode ? `Post ${item.postCode}` : ""}
                        </p>
                      )}
                      {(item.sourcePlatform || item.contentCategory) && (
                        <p className="mt-1 text-xs text-muted">
                          {item.sourcePlatform
                            ? item.sourcePlatform === "snapchat"
                              ? "Snapchat"
                              : "Instagram"
                            : "Uploaded file"}
                          {item.contentCategory
                            ? ` · ${CATEGORY_LABELS[item.contentCategory]}`
                            : ""}
                        </p>
                      )}
                      {item.caption && (
                        <p className="mt-1.5 line-clamp-2 text-xs text-muted/90" title={item.caption}>
                          {item.caption}
                        </p>
                      )}
                    </div>

                    <div className="mt-auto flex flex-col gap-2 pt-1">
                      <div className="flex gap-2">
                        <a
                          href={item.downloadUrl}
                          download={item.originalFilename}
                          className="btn-primary min-w-0 flex-1 text-xs sm:text-sm"
                        >
                          Download
                        </a>
                        <button
                          type="button"
                          onClick={() => setPreviewItem(item)}
                          className="btn-secondary shrink-0 px-3 text-xs sm:text-sm"
                        >
                          Preview
                        </button>
                        <a
                          href={item.previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-secondary shrink-0 px-3 text-xs sm:text-sm"
                          title="Open original media in a new tab"
                        >
                          Open
                        </a>
                      </div>

                      {isConfirming ? (
                        <div className="flex items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 p-2">
                          <span className="flex-1 text-xs font-medium text-danger">
                            Delete from R2 &amp; DB?
                          </span>
                          <button
                            type="button"
                            disabled={mediaActionInProgress}
                            onClick={() => void handleDelete(item)}
                            className="rounded-lg bg-danger px-3 py-1.5 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-50"
                          >
                            {isDeleting ? "Deleting…" : "Confirm"}
                          </button>
                          <button
                            type="button"
                            disabled={mediaActionInProgress}
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-ink hover:border-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          disabled={mediaActionInProgress}
                          className="w-full rounded-lg border border-line/80 px-3 py-2 text-xs font-medium text-muted transition-colors hover:border-danger/60 hover:text-danger"
                        >
                          Delete from R2 &amp; Library
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="mt-8 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-center text-sm text-muted sm:text-left">
                Page {page} of {totalPages} ({total} items)
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <nav aria-label="Media pages" className="flex items-center gap-1">
                  {pageNumbers.map((pageNumber, index) => (
                    <span key={pageNumber} className="flex items-center gap-1">
                      {index > 0 && pageNumber - pageNumbers[index - 1] > 1 && (
                        <span aria-hidden="true" className="px-1 text-sm text-muted">
                          …
                        </span>
                      )}
                      <button
                        type="button"
                        aria-current={pageNumber === page ? "page" : undefined}
                        aria-label={`Page ${pageNumber}`}
                        disabled={loading}
                        onClick={() => goToPage(pageNumber)}
                        className={`h-9 min-w-9 rounded-lg border px-2 text-sm font-medium ${
                          pageNumber === page
                            ? "border-accent bg-accent/15 text-ink"
                            : "border-line text-muted hover:text-ink"
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        {pageNumber}
                      </button>
                    </span>
                  ))}
                </nav>
                <form
                  aria-label="Go to a specific media page"
                  className="flex items-center gap-1.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const formData = new FormData(event.currentTarget);
                    goToPage(Number(formData.get("page")));
                  }}
                >
                  <label htmlFor="media-page-jump" className="sr-only">
                    Go to page
                  </label>
                  <input
                    key={page}
                    id="media-page-jump"
                    name="page"
                    type="number"
                    min={1}
                    max={totalPages}
                    step={1}
                    required
                    defaultValue={page}
                    disabled={loading}
                    className="h-9 w-16 rounded-lg border border-line bg-canvas px-2 text-center text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                  <button type="submit" disabled={loading} className="btn-secondary">
                    Go
                  </button>
                </form>
              </div>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => goToPage(page - 1)}
                  className="btn-secondary"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages || loading}
                  onClick={() => goToPage(page + 1)}
                  className="btn-secondary"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {previewItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewItem.originalFilename}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-paper"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">
                  {previewItem.originalFilename}
                </p>
                <p className="text-xs text-muted">
                  {mediaTypeLabel(previewItem.mediaType)} · {formatBytes(previewItem.fileSize)} ·{" "}
                  {previewItem.mimeType}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a
                  href={previewItem.downloadUrl}
                  download={previewItem.originalFilename}
                  className="btn-primary min-h-9 px-3 text-xs sm:text-sm"
                >
                  Download
                </a>
                <a
                  href={previewItem.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary min-h-9 px-3 text-xs sm:text-sm"
                >
                  Open tab
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="btn-secondary min-h-9 px-3 text-xs sm:text-sm"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="flex flex-1 items-center justify-center overflow-auto bg-black/60 p-4">
              {previewItem.mediaType === "video" ? (
                <video
                  src={previewItem.previewUrl}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-[72vh] w-auto max-w-full rounded-lg"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewItem.previewUrl}
                  alt={previewItem.originalFilename}
                  className="max-h-[72vh] w-auto max-w-full rounded-lg object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
