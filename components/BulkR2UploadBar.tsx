"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  formatBytes,
  type StoredMediaRecord,
} from "@/lib/media-types";
import {
  SessionExpiredError,
  uploadLookupKey,
  uploadMediaToR2,
} from "@/lib/r2-client";
import type { R2UploadTarget } from "@/components/R2UploadActions";

export interface BulkUploadItem {
  id: string;
  label: string;
  target: Omit<R2UploadTarget, "mediaType"> & {
    mediaType: "image" | "video";
  };
}

type ItemStatus = {
  kind: "uploaded" | "stored" | "failed";
  message: string;
};

export default function BulkR2UploadBar({
  visibleItems,
  selectedItems,
  selectedIds,
  uploadedMap,
  onToggleVisibleSelection,
  onClearSelection,
  onUploaded,
  onUploadingChange,
}: {
  visibleItems: BulkUploadItem[];
  selectedItems: BulkUploadItem[];
  selectedIds: Set<string>;
  uploadedMap: Record<string, StoredMediaRecord>;
  onToggleVisibleSelection: (ids: string[], selected: boolean) => void;
  onClearSelection: () => void;
  onUploaded: (lookupKey: string, record: StoredMediaRecord) => void;
  onUploadingChange: (uploading: boolean) => void;
}) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number; current: string } | null>(null);
  const [statuses, setStatuses] = useState<Record<string, ItemStatus>>({});
  const [statusItems, setStatusItems] = useState<BulkUploadItem[]>([]);
  const [completion, setCompletion] = useState<{
    selectionKey: string;
    succeeded: number;
    failed: number;
  } | null>(null);

  const selectionKey = selectedItems.map((item) => item.id).join(",");
  const currentCompletion =
    completion?.selectionKey === selectionKey ? completion : null;
  const allVisibleSelected =
    visibleItems.length > 0 && visibleItems.every((item) => selectedIds.has(item.id));

  function clearSelection() {
    onClearSelection();
    setProgress(null);
    setStatuses({});
    setStatusItems([]);
    setCompletion(null);
  }

  async function uploadSelected() {
    if (!selectedItems.length || uploading) return;

    const items = [...selectedItems];
    setUploading(true);
    onUploadingChange(true);
    setProgress({ completed: 0, total: items.length, current: "" });
    setStatuses({});
    setStatusItems(items);
    setCompletion(null);

    let uploadedCount = 0;
    let alreadyStoredCount = 0;
    let failedCount = 0;
    let completed = 0;
    const recordsInBatch: Record<string, StoredMediaRecord> = {};
    const nextStatuses: Record<string, ItemStatus> = {};

    try {
      for (const item of items) {
        const { target } = item;
        const key = uploadLookupKey(target.mediaType, target.mediaUrl);
        const existing = uploadedMap[key] || recordsInBatch[key];

        if (existing) {
          recordsInBatch[key] = existing;
          onUploaded(key, existing);
          nextStatuses[item.id] = { kind: "stored", message: "Already stored in R2." };
          alreadyStoredCount += 1;
          completed += 1;
          setStatuses({ ...nextStatuses });
          setProgress({ completed, total: items.length, current: "" });
          continue;
        }

        setProgress({ completed, total: items.length, current: item.label });
        try {
          const result = await uploadMediaToR2(target);
          recordsInBatch[key] = result.item;
          onUploaded(key, result.item);
          nextStatuses[item.id] = result.alreadyUploaded
            ? { kind: "stored", message: "Already stored in R2." }
            : {
                kind: "uploaded",
                message: `Uploaded to R2 (${formatBytes(result.item.fileSize)} · ${result.item.format.toUpperCase()}).`,
              };
          if (result.alreadyUploaded) alreadyStoredCount += 1;
          else uploadedCount += 1;
        } catch (error) {
          if (error instanceof SessionExpiredError) {
            router.replace("/login");
            router.refresh();
            return;
          }
          nextStatuses[item.id] = {
            kind: "failed",
            message: error instanceof Error ? error.message : "Upload to R2 failed.",
          };
          failedCount += 1;
        }

        completed += 1;
        setStatuses({ ...nextStatuses });
        setProgress({ completed, total: items.length, current: "" });
      }

      setCompletion({
        selectionKey: items.map((item) => item.id).join(","),
        succeeded: uploadedCount + alreadyStoredCount,
        failed: failedCount,
      });
    } finally {
      setUploading(false);
      onUploadingChange(false);
    }
  }

  return (
    <section
      aria-label="Bulk upload selected media"
      className="mt-5 rounded-2xl border border-line bg-paper p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <p className="min-w-0 flex-1 text-sm font-semibold text-ink">
          Selected: {selectedItems.length} media {selectedItems.length === 1 ? "item" : "items"}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              onToggleVisibleSelection(
                visibleItems.map((item) => item.id),
                !allVisibleSelected
              )
            }
            disabled={uploading || !visibleItems.length}
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-line px-3.5 py-2 text-sm font-medium text-ink hover:border-ink disabled:opacity-50"
          >
            {allVisibleSelected ? "Deselect visible" : "Select all visible"}
          </button>
          <button
            type="button"
            onClick={() => void uploadSelected()}
            disabled={uploading || !selectedItems.length}
            className="btn-primary min-h-10 px-4"
          >
            {uploading
              ? `Uploading ${progress?.completed ?? 0}/${progress?.total ?? selectedItems.length}…`
              : "Upload Selected to R2"}
          </button>
          <button
            type="button"
            onClick={clearSelection}
            disabled={uploading || !selectedItems.length}
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-line px-3.5 py-2 text-sm font-medium text-muted hover:text-ink disabled:opacity-50"
          >
            Clear selection
          </button>
        </div>
      </div>

      {progress && (
        <div className="mt-3">
          <progress
            value={progress.completed}
            max={progress.total}
            aria-label="Bulk upload progress"
            className="h-2 w-full accent-accent"
          />
          {uploading && progress.current ? (
            <p role="status" className="mt-1 truncate text-xs text-muted">
              Uploading {Math.min(progress.completed + 1, progress.total)} of {progress.total}: {progress.current}
            </p>
          ) : currentCompletion ? (
            <p
              role={currentCompletion.failed ? "alert" : "status"}
              className={`mt-1 text-sm ${
                currentCompletion.failed ? "text-danger" : "text-ok"
              }`}
            >
              {currentCompletion.failed
                ? `${currentCompletion.succeeded} succeeded, ${currentCompletion.failed} failed`
                : `${currentCompletion.succeeded} upload${currentCompletion.succeeded === 1 ? "" : "s"} successful`}
            </p>
          ) : null}
        </div>
      )}

      {statusItems.length > 0 && (
        <ul aria-live="polite" className="mt-2 max-h-32 space-y-1 overflow-y-auto text-xs">
          {statusItems.map((item) => {
            const status = statuses[item.id];
            if (!status) return null;
            return (
              <li
                key={item.id}
                className={
                  status.kind === "failed"
                    ? "text-danger"
                    : status.kind === "uploaded"
                      ? "text-ok"
                      : "text-muted"
                }
              >
                <span className="font-medium">{item.label}:</span> {status.message}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
