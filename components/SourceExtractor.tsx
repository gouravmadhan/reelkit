"use client";

import JSZip from "jszip";
import { useEffect, useMemo, useState } from "react";
import BulkR2UploadBar, { type BulkUploadItem } from "@/components/BulkR2UploadBar";
import SourceCard from "@/components/SourceCard";
import { fileStem } from "@/lib/filename";
import { fetchVerified, saveBlob } from "@/lib/media";
import type { MediaContentCategory, StoredMediaRecord, StoredMediaType } from "@/lib/media-types";
import { expiryOf, parseMedia, shortcodeOf, type ParseResult } from "@/lib/pagesource";
import { checkUploadedMedia } from "@/lib/r2-client";

type Filter = "all" | "video" | "image";

export default function SourceExtractor({
  link,
  onLinkChange,
}: {
  link: string;
  onLinkChange: (value: string) => void;
}) {
  const [source, setSource] = useState("");
  const [result, setResult] = useState<ParseResult | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [quality, setQuality] = useState<"best" | "low">("best");
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [zipping, setZipping] = useState(false);
  const [uploadedMap, setUploadedMap] = useState<Record<string, StoredMediaRecord>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkUploading, setBulkUploading] = useState(false);

  const viewSource = useMemo(() => {
    const t = link.trim().replace(/^view-source:/i, "");
    return /^https?:\/\//i.test(t) ? `view-source:${t}` : "";
  }, [link]);

  const items = useMemo(() => result?.items ?? [], [result]);
  // Named after the post: username-code, code, or username-storyId; the item number follows.
  const stemOf = (item: { user?: string; id?: string }) =>
    fileStem({ username: item.user || result?.user, code: result?.code, id: item.id }, "story");

  function extract(input = source) {
    setError("");
    setNote("");
    setChoice({});
    setSelectedIds(new Set());
    const parsed = parseMedia(input, shortcodeOf(link));
    setResult(parsed);
    if (!parsed.items.length) {
      setError("No media found. Paste the complete page source (Ctrl+A, then Ctrl+C on the view-source tab).");
    } else {
      setNote(`Found ${parsed.items.length} ${parsed.items.length === 1 ? "item" : "items"}.`);
    }
  }

  async function copyViewSource() {
    try {
      await navigator.clipboard.writeText(viewSource);
      setNote("Link copied. Paste it into a new tab's address bar.");
    } catch {
      setNote("Couldn't copy. Select the link and copy it yourself.");
    }
  }

  async function copyMentions(names: string[]) {
    try {
      await navigator.clipboard.writeText(names.join("\n"));
      setNote(`Copied ${names.length} link${names.length === 1 ? "" : "s"}.`);
    } catch {
      setNote("Couldn't copy. Select the names and copy them yourself.");
    }
  }

  // Quality: a per-item choice wins, otherwise the global setting (highest or lowest).
  const tags = useMemo(() => {
    const all = new Map<string, { username: string; name: string; source: string }>();
    const put = (t: { username: string; name: string; source: string }) => {
      const k = t.username.toLowerCase();
      const prev = all.get(k);
      all.set(k, { ...t, name: t.name || prev?.name || "" });
    };
    (result?.tags ?? []).forEach(put);
    items.forEach((it) => it.mentions.forEach(put));
    return [...all.values()];
  }, [result, items]);

  const rows = useMemo(
    () =>
      items.map((item, i) => {
        const pick = (kind: "v" | "i", length: number) => {
          const c = choice[`${i}:${kind}`];
          if (c !== undefined && c < length) return c;
          return quality === "low" ? length - 1 : 0;
        };
        const vPick = item.videos.length ? pick("v", item.videos.length) : 0;
        const iPick = item.images.length ? pick("i", item.images.length) : 0;
        return {
          item,
          vPick,
          iPick,
          video: item.videos.length ? item.videos[vPick] : null,
          image: item.images.length ? item.images[iPick] : null,
        };
      }),
    [items, choice, quality]
  );
  const visible = rows.filter((r) => (filter === "video" ? r.video : filter === "image" ? !r.video && r.image : true));

  const sourceUrl = /^https?:\/\//i.test(link.trim()) ? link.trim() : undefined;
  const contentCategory: MediaContentCategory = /instagram\.com\/stories\//i.test(link)
    ? "stories"
    : /instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\//i.test(link)
      ? "posts"
      : "other";
  const bulkItems: BulkUploadItem[] = rows.flatMap((row, index) => {
    const media = row.video || row.image;
    if (!media) return [];
    const mediaType = row.video ? "video" : "image";
    const stem = stemOf(row.item);
    const filename = `${stem}-${index + 1}.${mediaType === "video" ? "mp4" : "jpg"}`;
    return [
      {
        id: String(index),
        label: filename,
        target: {
          mediaUrl: media.url,
          mediaType,
          filename,
          sourceUrl,
          index,
          postCode: result?.code || undefined,
          username: row.item.user || result?.user || undefined,
          sourcePlatform: "instagram",
          contentCategory,
          width: media.width,
          height: media.height,
        },
      },
    ];
  });
  const selectedItems = bulkItems.filter((item) => selectedIds.has(item.id));
  const visibleIds = new Set(visible.map((row) => String(rows.indexOf(row))));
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

  useEffect(() => {
    const checkList: Array<{ mediaUrl: string; mediaType: StoredMediaType }> = [];
    for (const r of rows) {
      if (r.video) {
        checkList.push({ mediaUrl: r.video.url, mediaType: "video" });
        if (r.image) checkList.push({ mediaUrl: r.image.url, mediaType: "thumbnail" });
      } else if (r.image) {
        checkList.push({ mediaUrl: r.image.url, mediaType: "image" });
      }
    }
    if (!checkList.length) return;
    let active = true;
    void checkUploadedMedia(checkList).then((found) => {
      if (active && Object.keys(found).length) {
        setUploadedMap((prev) => ({ ...prev, ...found }));
      }
    });
    return () => {
      active = false;
    };
  }, [rows]);

  async function downloadAll() {
    setZipping(true);
    setError("");
    try {
      const zip = new JSZip();
      let count = 0;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (!visible.includes(r)) continue;
        const n = i + 1;
        if (r.video) {
          const { blob, ext } = await fetchVerified(r.video.url, true, i);
          zip.file(`${stemOf(r.item)}-${n}.${ext}`, blob);
          count++;
        } else if (r.image) {
          const { blob, ext } = await fetchVerified(r.image.url, false, i);
          zip.file(`${stemOf(r.item)}-${n}.${ext}`, blob);
          count++;
        }
      }
      if (!count) throw new Error("Nothing to download with this filter.");
      const archive = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      saveBlob(archive, `${fileStem({ username: result?.user, code: result?.code }, "stories")}-media.zip`);
      setNote("ZIP saved to your device.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't create the ZIP.");
    } finally {
      setZipping(false);
    }
  }

  const first = items[0] && (items[0].video || items[0].image);
  const expires = first ? expiryOf(first.url) : null;

  return (
    <div className="w-full">
      <div className="rounded-2xl border border-line bg-paper p-4 sm:p-5">
        <h2 className="font-display text-xl text-ink">1. Open the page source</h2>
        <p className="mt-1 text-sm text-muted">
          Use this for stories and accounts you follow, or when the link fetch fails. Paste the link, open its
          view-source version while logged in to Instagram, then copy everything on that page.
        </p>

        <label htmlFor="src-link" className="sr-only">
          Instagram link
        </label>
        <input
          id="src-link"
          type="url"
          inputMode="url"
          autoComplete="off"
          value={link}
          onChange={(e) => onLinkChange(e.target.value)}
          placeholder="https://www.instagram.com/stories/… or /p/…"
          className="mt-3 h-12 w-full rounded-xl border border-line bg-canvas px-4 text-base text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />

        {viewSource && (
          <div className="mt-3">
            <code className="block overflow-x-auto whitespace-nowrap rounded-lg bg-canvas px-3 py-2 text-xs text-muted">
              {viewSource}
            </code>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={copyViewSource} className="btn-secondary">
                Copy view-source link
              </button>
              <a href={viewSource} target="_blank" rel="noopener noreferrer" className="btn-secondary">
                Open
              </a>
            </div>
            <p className="mt-2 text-xs text-muted">
              Browsers often block sites from opening view-source links. If Open does nothing, paste the copied link
              into a new tab&rsquo;s address bar.
            </p>
          </div>
        )}
      </div>

      <div className="mt-4 rounded-2xl border border-line bg-paper p-4 sm:p-5">
        <h2 className="font-display text-xl text-ink">2. Paste the page source</h2>
        <p className="mt-1 text-sm text-muted">
          On the view-source tab press Ctrl+A, then Ctrl+C, and paste everything below.
        </p>
        <label htmlFor="src-text" className="sr-only">
          Page source
        </label>
        <textarea
          id="src-text"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text/plain");
            if (pasted.trim()) {
              setSource(pasted);
              extract(pasted);
            }
          }}
          placeholder="<!DOCTYPE html><html …"
          spellCheck={false}
          className="mt-3 h-40 w-full resize-y rounded-xl border border-line bg-canvas p-3 font-mono text-xs text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => extract()} disabled={!source.trim()} className="btn-primary px-6">
            Extract media
          </button>
          {source && (
            <>
              <span className="text-sm text-muted">{Math.round(source.length / 1024)} KB pasted</span>
              <button
                type="button"
                onClick={() => {
                  setSource("");
                  setResult(null);
                  setSelectedIds(new Set());
                  setError("");
                  setNote("");
                }}
                className="rounded-lg px-3 py-2 text-sm font-medium text-accent hover:bg-accent/10"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      <div aria-live="polite" className="mt-4 min-h-6">
        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}
        {!error && note && (
          <p role="status" className="text-sm text-ok">
            {note}
          </p>
        )}
      </div>

      {items.length > 0 && (
        <section className="mt-6" aria-label="Results">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-2xl text-ink">
              {items.length} {items.length === 1 ? "item" : "items"}
              {result?.user ? ` · @${result.user}` : ""}
            </h2>
            <button type="button" onClick={downloadAll} disabled={zipping || !visible.length} className="btn-secondary">
              {zipping ? "Building ZIP…" : `Download all (${visible.length}) as ZIP`}
            </button>
          </div>

          {expires && (
            <p className="mt-2 text-sm text-muted">Links expire around {expires.toLocaleString()}. Download before then.</p>
          )}

          {tags.length > 0 && (
            <div className="mt-4 rounded-xl border border-line bg-paper p-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm text-ink">Mentioned &amp; tagged accounts ({tags.length})</strong>
                <button
                  type="button"
                  onClick={() => copyMentions(tags.map((t) => `https://www.instagram.com/${t.username}`))}
                  className="rounded-lg px-3 py-1.5 text-sm font-medium text-accent hover:bg-accent/10"
                >
                  Copy links
                </button>
              </div>
              <ul className="mt-2 flex flex-col gap-1.5">
                {tags.map((t) => (
                  <li key={t.username} className="text-sm leading-6">
                    <a
                      href={`https://www.instagram.com/${t.username}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t.source}
                      className="break-all text-accent underline underline-offset-2 hover:text-accent-strong"
                    >
                      https://www.instagram.com/{t.username}
                    </a>
                    {t.name ? <span className="text-muted"> · {t.name}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {(
              [
                ["all", "Everything"],
                ["video", "Videos only"],
                ["image", "Photos only"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                aria-pressed={filter === key}
                className={`rounded-full border px-4 py-2 text-sm font-medium ${
                  filter === key ? "border-accent bg-accent/15 text-ink" : "border-line text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-sm text-muted">
              Quality
              <select
                value={quality}
                onChange={(e) => {
                  setQuality(e.target.value as "best" | "low");
                  setChoice({});
                }}
                className="rounded-lg border border-line bg-canvas px-2 py-1.5 text-sm text-ink"
              >
                <option value="best">Highest available</option>
                <option value="low">Lowest (smaller files)</option>
              </select>
            </label>
          </div>

          <div className="mt-5 grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((r, i) =>
              visible.includes(r) ? (
                <SourceCard
                  key={`${(r.video || r.image)?.url.split("?")[0]}-${i}`}
                  item={r.item}
                  number={i + 1}
                  total={items.length}
                  stem={stemOf(r.item)}
                  postCode={result?.code || undefined}
                  username={r.item.user || result?.user || undefined}
                  sourceUrl={/^https?:\/\//i.test(link.trim()) ? link.trim() : undefined}
                  video={r.video}
                  image={r.image}
                  videoPick={r.vPick}
                  imagePick={r.iPick}
                  onPick={(kind, index) => setChoice((c) => ({ ...c, [`${i}:${kind}`]: index }))}
                  selected={selectedIds.has(String(i))}
                  onToggleSelected={() => toggleSelected(String(i))}
                  selectionDisabled={bulkUploading}
                  uploadedMap={uploadedMap}
                  onUploaded={(key, record) =>
                    setUploadedMap((prev) => ({ ...prev, [key]: record }))
                  }
                />
              ) : null
            )}
          </div>
          <p className="mt-4 text-xs text-muted">
            If a preview won&rsquo;t play, Instagram only allows its videos in a tab of their own; the download buttons
            still work. Every version Instagram lists for an item is in its quality menu.
          </p>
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
    </div>
  );
}
