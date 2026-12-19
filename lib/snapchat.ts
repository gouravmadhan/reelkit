import type { MediaContentCategory } from "@/lib/media-types";

export interface SnapchatProfile {
  username: string;
  displayName: string;
  description: string | null;
  avatarUrl: string | null;
  address: string | null;
  profileUrl: string;
  followerCount: number | null;
}

export interface SnapchatMediaItem {
  id: string;
  category: MediaContentCategory;
  mediaType: "image" | "video";
  mediaUrl: string;
  thumbnailUrl: string | null;
  sourceUrl: string;
  title: string;
  description: string | null;
  createdAt: string | null;
  encodingFormat: string | null;
  durationMs?: number | null;
}

export interface SnapchatExtractionResult {
  username: string;
  profileUrl: string;
  profile: SnapchatProfile;
  items: SnapchatMediaItem[];
}

type JsonRecord = Record<string, unknown>;

const SNAPCHAT_HOSTS = new Set(["snapchat.com", "www.snapchat.com"]);
const SNAPCHAT_MEDIA_HOSTS = new Set([
  "cf-st.sc-cdn.net",
  "bolt-gcdn.sc-cdn.net",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function firstUrl(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const url = firstUrl(entry);
      if (url) return url;
    }
  }
  if (isRecord(value)) return firstString(value.url, value["@id"]);
  return null;
}

function jsonLdTypes(value: JsonRecord): string[] {
  const type = value["@type"];
  return (Array.isArray(type) ? type : [type]).filter(
    (entry): entry is string => typeof entry === "string"
  );
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function parseJsonLd(html: string): unknown[] {
  const documents: unknown[] = [];
  const scriptPattern =
    /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;

  for (const match of html.matchAll(scriptPattern)) {
    try {
      documents.push(JSON.parse(decodeHtmlEntities(match[1].trim())));
    } catch {
      continue;
    }
  }
  return documents;
}

function parseFlightData(html: string): unknown[] {
  const documents: unknown[] = [];
  const pushPattern =
    /self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g;
  let match: RegExpExecArray | null;

  while ((match = pushPattern.exec(html))) {
    try {
      const chunk: unknown = JSON.parse(match[1]);
      if (typeof chunk !== "string") continue;
      const separator = chunk.indexOf(":");
      if (separator < 0) continue;

      const serialized = chunk.slice(separator + 1).trim();
      if (!serialized.startsWith("{") && !serialized.startsWith("[")) continue;
      documents.push(JSON.parse(serialized));
    } catch {
      continue;
    }
  }
  return documents;
}

function walkJsonLd(value: unknown, visit: (entry: JsonRecord) => void): void {
  if (Array.isArray(value)) {
    value.forEach((entry) => walkJsonLd(entry, visit));
    return;
  }
  if (!isRecord(value)) return;

  visit(value);
  for (const child of Object.values(value)) walkJsonLd(child, visit);
}

function isSnapchatPageUrl(rawUrl: string | null): boolean {
  if (!rawUrl) return false;
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && SNAPCHAT_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isSnapchatMediaUrl(rawUrl: string | null): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && SNAPCHAT_MEDIA_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function normalizeSnapchatUsername(input: string): string {
  const value = input.trim();
  if (!value) throw new Error("Enter a Snapchat username or profile URL.");

  let username = value;
  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error("Enter a valid Snapchat profile URL.");
    }
    if (
      url.protocol !== "https:" ||
      !SNAPCHAT_HOSTS.has(url.hostname.toLowerCase()) ||
      url.username ||
      url.password ||
      url.port
    ) {
      throw new Error("Use a Snapchat profile URL such as snapchat.com/add/username.");
    }
    const match = url.pathname.match(/^\/(?:add\/|@)([^/]+)\/?$/i);
    if (!match) {
      throw new Error("Use a Snapchat profile URL such as snapchat.com/add/username.");
    }
    try {
      username = decodeURIComponent(match[1]);
    } catch {
      throw new Error("The Snapchat username in that URL is invalid.");
    }
  } else {
    username = value.replace(/^@/, "");
  }

  if (!/^[A-Za-z0-9._-]{1,64}$/.test(username)) {
    throw new Error("Snapchat usernames can contain only letters, numbers, dots, underscores, and hyphens.");
  }
  return username;
}

export function normalizeSnapchatShareUrl(input: string): string | null {
  const value = input.trim();
  if (!/^https:\/\//i.test(value)) return null;

  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !SNAPCHAT_HOSTS.has(url.hostname.toLowerCase()) ||
      url.username ||
      url.password ||
      url.port ||
      !/^\/t\/[A-Za-z0-9_-]+\/?$/i.test(url.pathname)
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function snapchatUsernameFromProfilePage(html: string): string | null {
  for (const document of parseJsonLd(html)) {
    let username: string | null = null;
    walkJsonLd(document, (entry) => {
      if (username || !jsonLdTypes(entry).includes("ProfilePage")) return;
      const person = isRecord(entry.mainEntity) ? entry.mainEntity : null;
      if (!person || !jsonLdTypes(person).includes("Person")) return;
      const candidate = firstString(
        person.alternateName,
        isRecord(person.identifier) ? person.identifier.value : null
      );
      if (candidate && /^[A-Za-z0-9._-]{1,64}$/.test(candidate)) {
        username = candidate;
      }
    });
    if (username) return username;
  }
  return null;
}

function categoryFromMetadata(entry: JsonRecord): MediaContentCategory {
  const candidates = [
    entry.url,
    firstUrl(entry.mainEntityOfPage),
    entry.embedUrl,
    entry.contentUrl,
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    try {
      const url = new URL(candidate);
      if (!SNAPCHAT_HOSTS.has(url.hostname.toLowerCase())) continue;
      const segments = url.pathname.toLowerCase().split("/").filter(Boolean);
      if (segments.includes("spotlight")) return "spotlight";
      // Public-profile Story Highlights are exposed as /highlight/ entries.
      if (segments.includes("highlight") || segments.includes("story") || segments.includes("stories")) {
        return "stories";
      }
      if (segments.includes("post") || segments.includes("posts")) return "posts";
    } catch {
      continue;
    }
  }

  const explicit = firstString(entry.contentCategory, entry.category, entry.contentType)?.toLowerCase();
  if (explicit === "post" || explicit === "posts") return "posts";
  if (explicit === "live_story" || explicit === "current_story" || explicit === "current-stories") {
    return "current-stories";
  }
  if (explicit === "story" || explicit === "stories" || explicit === "highlight") return "stories";
  if (explicit === "spotlight") return "spotlight";
  return "other";
}

function mediaTypeFromMetadata(entry: JsonRecord): "image" | "video" | null {
  const types = jsonLdTypes(entry);
  const format = firstString(entry.encodingFormat)?.toLowerCase() || "";

  if (types.includes("VideoObject") || format.startsWith("video/")) return "video";
  if (types.includes("ImageObject") || format.startsWith("image/")) return "image";
  return null;
}

function mediaObjects(documents: unknown[]): JsonRecord[] {
  const found: JsonRecord[] = [];
  const visited = new Set<JsonRecord>();
  const collect = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (!isRecord(value) || visited.has(value)) return;
    visited.add(value);

    const types = jsonLdTypes(value);
    if (types.includes("VideoObject") || types.includes("ImageObject")) {
      found.push(value);
      return;
    }
    if (types.includes("ItemList")) {
      collect(value.itemListElement);
      return;
    }
    if (types.includes("ListItem")) {
      collect(value.item);
      return;
    }
    if (value["@graph"]) collect(value["@graph"]);
  };
  documents.forEach(collect);
  return found;
}

function profileFromDocuments(
  documents: unknown[],
  username: string,
  profileUrl: string
): SnapchatProfile | null {
  const profilePages: JsonRecord[] = [];
  documents.forEach((document) =>
    walkJsonLd(document, (entry) => {
      if (jsonLdTypes(entry).includes("ProfilePage")) profilePages.push(entry);
    })
  );

  for (const page of profilePages) {
    const person = isRecord(page.mainEntity) ? page.mainEntity : null;
    if (!person || !jsonLdTypes(person).includes("Person")) continue;
    const responseUsername = firstString(
      person.alternateName,
      isRecord(person.identifier) ? person.identifier.value : null
    );
    if (responseUsername && responseUsername.toLowerCase() !== username.toLowerCase()) continue;

    const profilePageUrl = firstString(person.url, page.url);
    if (profilePageUrl && !isSnapchatPageUrl(profilePageUrl)) continue;

    const followAction = Array.isArray(person.interactionStatistic)
      ? person.interactionStatistic.find(
          (entry) =>
            isRecord(entry) &&
            JSON.stringify(entry.interactionType).toLowerCase().includes("follow")
        )
      : null;

    return {
      username: responseUsername || username,
      displayName: firstString(person.name) || responseUsername || username,
      description: firstString(person.description),
      avatarUrl: isSnapchatMediaUrl(firstUrl(person.image)) ? firstUrl(person.image) : null,
      address: firstString(person.address),
      profileUrl,
      followerCount:
        isRecord(followAction) && typeof followAction.userInteractionCount === "number"
          ? followAction.userInteractionCount
          : null,
    };
  }
  return null;
}

function timestampToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isProfilePathForUsername(path: string | null, username: string, profileUrl: string): boolean {
  if (!path) return false;
  try {
    const url = new URL(path, profileUrl);
    return (
      url.protocol === "https:" &&
      SNAPCHAT_HOSTS.has(url.hostname.toLowerCase()) &&
      url.pathname.toLowerCase() === `/@${username}`.toLowerCase()
    );
  } catch {
    return false;
  }
}

function pageUrlFromPath(path: string | null, profileUrl: string): string | null {
  if (!path) return null;
  try {
    const url = new URL(path, profileUrl);
    return isSnapchatPageUrl(url.toString()) ? url.toString() : null;
  } catch {
    return null;
  }
}

function profileFromFlightDocuments(
  documents: unknown[],
  username: string,
  profileUrl: string
): SnapchatProfile | null {
  let matchedProfile = false;
  let displayName: string | null = null;
  for (const document of documents) {
    walkJsonLd(document, (entry) => {
      if (isProfilePathForUsername(firstString(entry.profilePath), username, profileUrl)) {
        matchedProfile = true;
      }

      const tile = isRecord(entry.tile) ? entry.tile : null;
      if (tile?.contentType === "live_story") {
        displayName ||= firstString(tile.creatorName, tile.title);
      }
    });
  }

  if (!matchedProfile) return null;
  return {
    username,
    displayName: displayName || username,
    description: null,
    avatarUrl: null,
    address: null,
    profileUrl,
    followerCount: null,
  };
}

function currentStoryItems(
  documents: unknown[],
  username: string,
  profileUrl: string
): SnapchatMediaItem[] {
  const storyThumbnails = new Map<string, string>();
  const contexts: Array<{ entry: JsonRecord; playback: JsonRecord }> = [];

  for (const document of documents) {
    walkJsonLd(document, (record) => {
      const tile = isRecord(record.tile) ? record.tile : null;
      const tileId = tile && firstString(tile.id);
      const thumbnailUrl = tile && firstUrl(tile.thumbnailUrl);
      if (
        tile?.contentType === "live_story" &&
        tileId &&
        isSnapchatMediaUrl(thumbnailUrl)
      ) {
        storyThumbnails.set(tileId, thumbnailUrl);
      }

      const entry = isRecord(record.entry) ? record.entry : null;
      const playback = entry && isRecord(entry.playback) ? entry.playback : null;
      if (
        !entry ||
        !playback ||
        playback.kind !== "story" ||
        !isProfilePathForUsername(firstString(record.profilePath), username, profileUrl)
      ) {
        return;
      }
      contexts.push({ entry, playback });
    });
  }

  const items: SnapchatMediaItem[] = [];
  for (const { entry, playback } of contexts) {
    const sequence = isRecord(playback.sequence) ? playback.sequence : null;
    const slides = sequence && Array.isArray(sequence.items) ? sequence.items : [];
    const sourceUrl = pageUrlFromPath(firstString(entry.href), profileUrl) || profileUrl;
    const title = firstString(playback.title) || "Current Snapchat story";

    for (const slide of slides) {
      if (!isRecord(slide)) continue;
      const mediaType =
        slide.kind === "image" || slide.kind === "video" ? slide.kind : null;
      const mediaUrl = firstString(slide.src);
      if (!mediaType || !isSnapchatMediaUrl(mediaUrl)) continue;

      const slideId = firstString(slide.id) || mediaUrl;
      const slideThumbnail = firstUrl(slide.thumbnailUrl);
      const mappedThumbnail = storyThumbnails.get(slideId) || null;
      const thumbnailUrl = isSnapchatMediaUrl(slideThumbnail)
        ? slideThumbnail
        : mappedThumbnail;
      items.push({
        id: slideId,
        category: "current-stories",
        mediaType,
        mediaUrl,
        thumbnailUrl,
        sourceUrl,
        title: firstString(slide.title) || title,
        description: firstString(slide.description),
        createdAt: timestampToIso(playback.dateMs),
        encodingFormat: null,
        durationMs:
          typeof slide.dwellMs === "number" && Number.isFinite(slide.dwellMs)
            ? slide.dwellMs
            : null,
      });
    }
  }
  return items;
}

function storyHighlightItemsFromFlight(
  documents: unknown[],
  profileUrl: string
): SnapchatMediaItem[] {
  const items: SnapchatMediaItem[] = [];

  for (const document of documents) {
    walkJsonLd(document, (record) => {
      const tile = isRecord(record.tile) ? record.tile : null;
      const playback = isRecord(record.playback) ? record.playback : null;
      if (!tile || tile.contentType !== "story" || !playback || playback.kind !== "story") {
        return;
      }

      const sequence = isRecord(playback.sequence) ? playback.sequence : null;
      const slides = sequence && Array.isArray(sequence.items) ? sequence.items : [];
      const sourceUrl = pageUrlFromPath(firstString(tile.href), profileUrl) || profileUrl;
      const thumbnail = firstUrl(tile.thumbnailUrl);
      for (const [index, slide] of slides.entries()) {
        if (!isRecord(slide)) continue;
        const mediaType =
          slide.kind === "image" || slide.kind === "video" ? slide.kind : null;
        const mediaUrl = firstString(slide.src);
        if (!mediaType || !isSnapchatMediaUrl(mediaUrl)) continue;

        const slideThumbnail = firstUrl(slide.thumbnailUrl);
        items.push({
          id: firstString(slide.id) || mediaUrl,
          category: "stories",
          mediaType,
          mediaUrl,
          thumbnailUrl: isSnapchatMediaUrl(slideThumbnail)
            ? slideThumbnail
            : index === 0 && isSnapchatMediaUrl(thumbnail)
              ? thumbnail
              : null,
          sourceUrl,
          title: firstString(slide.title, tile.title, playback.title) || "Snapchat Story Highlight",
          description: firstString(slide.description, tile.description),
          createdAt:
            timestampToIso(record.postedAtMs) || timestampToIso(playback.dateMs),
          encodingFormat: null,
          durationMs:
            typeof slide.dwellMs === "number" && Number.isFinite(slide.dwellMs)
              ? slide.dwellMs
              : null,
        });
      }
    });
  }
  return items;
}

function spotlightItemsFromFlight(documents: unknown[], profileUrl: string): SnapchatMediaItem[] {
  const items: SnapchatMediaItem[] = [];
  const visited = new Set<JsonRecord>();

  for (const document of documents) {
    walkJsonLd(document, (record) => {
      const tile = isRecord(record.tile) ? record.tile : null;
      const playback = isRecord(record.playback) ? record.playback : null;
      const video = playback && isRecord(playback.video) ? playback.video : null;
      if (
        !tile ||
        tile.contentType !== "spotlight" ||
        !playback ||
        !video ||
        visited.has(record)
      ) {
        return;
      }
      visited.add(record);

      const mediaUrl = firstString(video.videoUrl);
      if (!isSnapchatMediaUrl(mediaUrl)) return;
      const posterUrl = firstUrl(video.posterUrl);
      const tileThumbnail = firstUrl(tile.thumbnailUrl);
      const thumbnailUrl = isSnapchatMediaUrl(posterUrl)
        ? posterUrl
        : isSnapchatMediaUrl(tileThumbnail)
          ? tileThumbnail
          : null;
      items.push({
        id: firstString(video.id, tile.id) || mediaUrl,
        category: "spotlight",
        mediaType: "video",
        mediaUrl,
        thumbnailUrl,
        sourceUrl: pageUrlFromPath(firstString(tile.href), profileUrl) || profileUrl,
        title: firstString(tile.title, tile.creatorName) || "Snapchat Spotlight",
        description: firstString(tile.description),
        createdAt: timestampToIso(video.uploadTimestampMs),
        encodingFormat: null,
      });
    });
  }
  return items;
}

export function parseSnapchatProfilePage(
  html: string,
  username: string
): SnapchatExtractionResult {
  if (!html.trim()) throw new Error("Snapchat returned an empty profile response.");

  const profileUrl = `https://www.snapchat.com/@${encodeURIComponent(username)}`;
  const documents = parseJsonLd(html);
  const flightDocuments = parseFlightData(html);

  const profile =
    profileFromDocuments(documents, username, profileUrl) ||
    profileFromFlightDocuments(flightDocuments, username, profileUrl);
  if (!profile) {
    throw new Error("That Snapchat profile is unavailable or Snapchat returned an unrecognized profile response.");
  }

  const seen = new Set<string>();
  const items: SnapchatMediaItem[] = [];
  for (const entry of mediaObjects(documents)) {
    const mediaType = mediaTypeFromMetadata(entry);
    const contentUrl = firstUrl(entry.contentUrl);
    const sourceUrl = firstString(entry.url, firstUrl(entry.mainEntityOfPage), entry.embedUrl);
    const mediaUrl = isSnapchatMediaUrl(contentUrl)
      ? contentUrl
      : mediaType === "image" && isSnapchatMediaUrl(firstUrl(entry.url))
        ? firstUrl(entry.url)
        : null;
    if (!mediaType || !mediaUrl) continue;

    const dedupeKey = `${mediaType}:${mediaUrl}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const id = sourceUrl
      ? sourceUrl.split("/").filter(Boolean).pop() || dedupeKey
      : dedupeKey;
    const thumbnailUrl = firstUrl(entry.thumbnailUrl);
    items.push({
      id,
      category: categoryFromMetadata(entry),
      mediaType,
      mediaUrl,
      thumbnailUrl: isSnapchatMediaUrl(thumbnailUrl) ? thumbnailUrl : null,
      sourceUrl: isSnapchatPageUrl(sourceUrl || null) ? sourceUrl! : profileUrl,
      title: firstString(entry.name) || "Snapchat media",
      description: firstString(entry.description),
      createdAt: firstString(entry.uploadDate, entry.datePublished),
      encodingFormat: firstString(entry.encodingFormat),
    });
  }

  for (const item of [
    ...currentStoryItems(flightDocuments, username, profileUrl),
    ...storyHighlightItemsFromFlight(flightDocuments, profileUrl),
    ...spotlightItemsFromFlight(flightDocuments, profileUrl),
  ]) {
    const dedupeKey = `${item.mediaType}:${item.mediaUrl}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    items.push(item);
  }

  return { username: profile.username, profileUrl, profile, items };
}
