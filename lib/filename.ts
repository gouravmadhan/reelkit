// File naming: every download is named after its post, so names differ between posts and
// phones don't treat a new download as "the same file again".

const clean = (s: string | undefined | null) => (s || "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "");

/** Name stem from whatever is known: username and/or post code, or a story id. */
export function fileStem(parts: { username?: string; code?: string; id?: string }, fallback = "reelkit"): string {
  const user = clean(parts.username);
  const code = clean(parts.code);
  const id = clean(parts.id);
  const stem = code ? [user, code] : id ? [user, id] : [user];
  return (stem.filter(Boolean).join("-") || fallback).slice(0, 80);
}

/** Reads the post code (and the username, if the URL has one) from an Instagram URL. */
export function stemFromUrl(link: string, fallback = "reelkit"): string {
  const m = String(link).match(/instagram\.com\/(?:([\w.]+)\/)?(?:p|reel|reels|tv)\/([\w-]+)/i);
  if (!m) return fallback;
  const user = m[1] && !/^(p|reel|reels|tv|share|stories)$/i.test(m[1]) ? m[1] : "";
  return fileStem({ username: user, code: m[2] }, fallback);
}

export const sanitizeStem = (value: string | null | undefined) => fileStem({ username: clean(value) }, "reelkit");
