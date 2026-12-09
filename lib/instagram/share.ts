// Resolves Instagram share links (https://www.instagram.com/share/<code>, /share/p/<code>,
// /share/reel/<code>) to the canonical post URL. Instagram answers these with a redirect, so we
// make a GET request without following it and read the Location header ourselves.

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";
const MAX_HOPS = 6;
const HOP_TIMEOUT_MS = 6_000;

const SHARE_PATH = /^\/share\/(?:(?:p|reel|reels|tv)\/)?[A-Za-z0-9_-]+$/i;
const CANONICAL_PATH = /^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)$/i;

export function isSharePath(pathname: string): boolean {
  return SHARE_PATH.test(pathname.replace(/\/+$/, ""));
}

function isInstagramHost(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return url.protocol === "https:" && (host === "instagram.com" || host === "www.instagram.com");
}

/** Returns https://www.instagram.com/<type>/<code>/ if the URL is a post, Reel or video page. */
function canonicalOf(url: URL): string | null {
  const match = url.pathname.replace(/\/+$/, "").match(CANONICAL_PATH);
  if (!match) return null;
  const type = match[1].toLowerCase() === "reels" ? "reel" : match[1].toLowerCase();
  return `https://www.instagram.com/${type}/${match[2]}/`;
}

/** Canonical URL from a login redirect such as /accounts/login/?next=%2Freel%2FABC%2F */
function fromLoginRedirect(url: URL): string | null {
  if (!/^\/accounts\/login/i.test(url.pathname)) return null;
  const next = url.searchParams.get("next");
  if (!next) return null;
  try {
    return canonicalOf(new URL(next, "https://www.instagram.com"));
  } catch {
    return null;
  }
}

/** Reads an attribute's value out of a single HTML tag. */
function attrOf(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/**
 * Finds the post address inside a returned page. Share links often answer 200 with the page itself,
 * whose <head> names the post in <link rel="canonical">, og:url, or the many
 * <link rel="alternate" href=".../p/<code>/?...&hl=xx"> language tags. Only the part before "?" is kept.
 */
function fromHtml(html: string): string | null {
  const head = html.slice(0, 200_000);
  const candidates: string[] = [];

  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attrOf(tag, "rel") || "").toLowerCase();
    const href = attrOf(tag, "href");
    if (href && (rel === "canonical" || rel === "alternate")) candidates.push(href);
  }
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    if ((attrOf(tag, "property") || "").toLowerCase() === "og:url") {
      const content = attrOf(tag, "content");
      if (content) candidates.push(content);
    }
  }

  for (const raw of candidates) {
    try {
      const url = new URL(raw.replace(/&amp;/g, "&"));
      if (!isInstagramHost(url)) continue;
      const canonical = canonicalOf(url);
      if (canonical) return canonical;
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

const HEADER_PROFILES: Array<Record<string, string>> = [
  {
    "User-Agent": BROWSER_UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  },
  // Plain request, like an API client sends. Instagram answers these differently at times.
  { Accept: "*/*" },
];

export async function resolveShareUrl(shareUrl: string): Promise<string> {
  let lastError: unknown;
  for (const headers of HEADER_PROFILES) {
    try {
      return await resolveWith(shareUrl, headers);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not resolve the share link.");
}

async function resolveWith(shareUrl: string, headers: Record<string, string>): Promise<string> {
  let current = new URL(shareUrl);

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    if (!isInstagramHost(current)) throw new Error("The share link redirected away from Instagram.");

    const response = await fetch(current, {
      method: "GET",
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(HOP_TIMEOUT_MS),
    });

    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => undefined);
      const next = new URL(location, current);
      if (!isInstagramHost(next)) throw new Error("The share link redirected away from Instagram.");

      const canonical = canonicalOf(next) ?? fromLoginRedirect(next);
      if (canonical) return canonical;
      current = next;
      continue;
    }

    // No redirect: some responses return the page itself, which names its canonical URL.
    if (response.ok) {
      const canonical = fromHtml((await response.text()).slice(0, 200_000));
      if (canonical) return canonical;
    } else {
      await response.body?.cancel().catch(() => undefined);
    }
    break;
  }

  throw new Error("Instagram did not return a post address for this share link.");
}
