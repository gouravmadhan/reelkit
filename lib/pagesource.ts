/* eslint-disable @typescript-eslint/no-explicit-any */
// Reads media out of an Instagram page source (or a raw JSON response):
// stories, posts, reels and multi-item (carousel) posts. Runs in the browser.

export interface Version {
  url: string;
  width?: number;
  height?: number;
}

export interface Mention {
  username: string;
  name: string;
  source: string;
}

export interface SourceItem {
  video: Version | null;
  image: Version | null;
  videos: Version[];
  images: Version[];
  mentions: Mention[];
  /** Account the item belongs to, and the item's own id (stories), when the page names them. */
  user?: string;
  id?: string;
}

export interface ParseResult {
  items: SourceItem[];
  code: string;
  user: string;
  tags: Mention[];
}

type Obj = any;

const area = (o: Version) => (o.width || 0) * (o.height || 0);
const pathOf = (u: string) => u.split("?")[0];

// All distinct versions of a file, largest first.
const versions = (list: unknown): Version[] => {
  const seen = new Set<string>();
  return (Array.isArray(list) ? [...list] : [])
    .filter((x: Obj) => x && x.url)
    .sort((a: Version, b: Version) => area(b) - area(a))
    .filter((x: Version) => {
      const k = pathOf(x.url);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
};

const mk = (videos: Version[], images: Version[], mentions: Mention[] = []): SourceItem => ({
  video: videos[0] || null,
  image: images[0] || null,
  videos,
  images,
  mentions,
});

// Walks a parsed JSON value and reports every {"ig_mention": {"username", "full_name"}}.
function deepMentions(node: Obj, report: (username: string, name: string) => void, depth = 0) {
  if (!node || typeof node !== "object" || depth > 60) return;
  if (Array.isArray(node)) {
    node.forEach((x) => deepMentions(x, report, depth + 1));
    return;
  }
  const m = node.ig_mention;
  if (m && typeof m === "object" && typeof m.username === "string") {
    report(m.username, typeof m.full_name === "string" ? m.full_name : "");
  }
  for (const k in node) deepMentions(node[k], report, depth + 1);
}

// Fallback: finds "ig_mention":{...} directly in the raw text, including HTML-escaped (&quot;)
// and backslash-escaped (\") copies, so mentions are found even when they sit outside any media block.
function rawMentions(source: string): Mention[] {
  const out = new Map<string, Mention>();
  const variants = [source];
  if (source.includes("&quot;")) variants.push(source.replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  if (source.includes('\\"')) variants.push(source.replace(/\\"/g, '"'));
  for (const text of variants) {
    for (const m of text.matchAll(/"ig_mention"\s*:\s*(\{[^{}]*\})/g)) {
      try {
        const o = JSON.parse(m[1]);
        if (typeof o.username === "string" && o.username) {
          const k = o.username.toLowerCase();
          if (!out.has(k)) {
            out.set(k, { username: o.username, name: typeof o.full_name === "string" ? o.full_name : "", source: "mention sticker" });
          }
        }
      } catch {
        /* skip malformed */
      }
    }
  }
  return [...out.values()];
}

// Accounts tagged or mentioned on a post or story: mention stickers, photo tags,
// collaborators and @names in the caption.
export function mentionsOf(n: Obj): Mention[] {
  const out = new Map<string, Mention>();
  const add = (username: unknown, name: unknown, source: string) => {
    if (typeof username !== "string" || !username) return;
    const k = username.toLowerCase();
    if (!out.has(k)) out.set(k, { username, name: typeof name === "string" ? name : "", source });
  };
  // Mention stickers: any "ig_mention" object anywhere inside this item (story stickers sit at
  // different depths depending on the page), not just under story_bloks_stickers.
  deepMentions(n, (u, name) => add(u, name, "mention sticker"));
  (n.reel_mentions || []).forEach((r: Obj) => r?.user && add(r.user.username, r.user.full_name, "mention sticker"));
  (n.usertags?.in || []).forEach((t: Obj) => t?.user && add(t.user.username, t.user.full_name, "photo tag"));
  (n.edge_media_to_tagged_user?.edges || []).forEach((e: Obj) => {
    const u = e?.node?.user;
    if (u) add(u.username, u.full_name, "photo tag");
  });
  [...(n.coauthor_producers || []), ...(n.invited_coauthor_producers || [])].forEach(
    (u: Obj) => u && add(u.username, u.full_name, "collaborator")
  );
  const cap = n.caption?.text || n.edge_media_to_caption?.edges?.[0]?.node?.text || "";
  for (const m of String(cap).matchAll(/@([A-Za-z0-9._]{1,30})/g)) add(m[1].replace(/\.+$/, ""), "", "caption");
  return [...out.values()];
}

// ---------- fallback: scan raw text for "video_versions" / "image_versions2" ----------
function grab(src: string, key: string): unknown[] {
  const out: unknown[] = [];
  let i = 0;
  while ((i = src.indexOf(`"${key}":`, i)) !== -1) {
    let j = i + key.length + 3;
    while (src[j] === " ") j++;
    const open = src[j];
    if (open === "[" || open === "{") {
      const close = open === "[" ? "]" : "}";
      let depth = 0;
      let inStr = false;
      let k = j;
      for (; k < src.length; k++) {
        const c = src[k];
        if (inStr) {
          if (c === "\\") k++;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === open) depth++;
        else if (c === close && --depth === 0) break;
      }
      let value: unknown = null;
      try {
        value = JSON.parse(src.slice(j, k + 1));
      } catch {
        /* ignore */
      }
      out.push(value);
      i = k;
    } else {
      out.push(null);
      i = j;
    }
  }
  return out;
}

function parseLegacy(source: string): SourceItem[] {
  let src = source;
  if (!src.includes('"video_versions"') && src.includes("&quot;")) {
    src = src.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  }
  const videos = grab(src, "video_versions");
  const images = grab(src, "image_versions2");
  const count = Math.max(videos.length, images.length);
  const seen = new Set<string>();
  const items: SourceItem[] = [];
  for (let i = 0; i < count; i++) {
    const img = images[i] as Obj;
    const item = mk(versions(videos[i]), versions(img && img.candidates));
    const key = pathOf((item.video || item.image || { url: "" }).url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items;
}

// ---------- main parser ----------
export function shortcodeOf(link: string): string {
  const m = String(link).match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/i);
  return m ? m[1] : "";
}

function jsonBlobs(src: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      /* skip */
    }
  }
  return out;
}

const isMedia = (n: Obj) =>
  n.image_versions2 || n.video_versions || n.carousel_media || n.edge_sidecar_to_children || typeof n.display_url === "string";

function collectMedia(node: Obj, out: Obj[]) {
  if (Array.isArray(node)) {
    node.forEach((n) => collectMedia(n, out));
    return;
  }
  if (node && typeof node === "object") {
    if (isMedia(node)) out.push(node);
    for (const k in node) collectMedia(node[k], out);
  }
}

const childrenOf = (n: Obj): Obj[] =>
  Array.isArray(n.carousel_media) && n.carousel_media.length
    ? n.carousel_media
    : n.edge_sidecar_to_children && Array.isArray(n.edge_sidecar_to_children.edges)
      ? n.edge_sidecar_to_children.edges.map((e: Obj) => e.node).filter(Boolean)
      : [];

const toItem = (n: Obj, parent?: Obj): SourceItem => {
  const user: string = n.user?.username || n.owner?.username || parent?.user?.username || parent?.owner?.username || "";
  const rawId = n.pk ?? n.id ?? "";
  const id = String(rawId).split("_")[0];
  const withIds = (it: SourceItem): SourceItem => ({ ...it, ...(user ? { user } : {}), ...(id ? { id } : {}) });
  if (n.image_versions2 || n.video_versions) {
    return withIds(
      mk(versions(n.video_versions), versions(n.image_versions2 && n.image_versions2.candidates), mentionsOf(n))
    );
  }
  const d = n.dimensions || {}; // older GraphQL shape
  return withIds(
    mk(
      n.video_url ? [{ url: n.video_url, width: d.width, height: d.height }] : [],
      n.display_url ? [{ url: n.display_url, width: d.width, height: d.height }] : [],
      mentionsOf(n)
    )
  );
};

function fromMeta(src: string): SourceItem[] {
  const meta = (p: string) => {
    const m = src.match(new RegExp(`<meta[^>]+property="${p}"[^>]+content="([^"]+)"`, "i"));
    return m ? m[1].replace(/&amp;/g, "&") : null;
  };
  const v = meta("og:video");
  const i = meta("og:image");
  return v || i ? [mk(v ? [{ url: v }] : [], i ? [{ url: i }] : [])] : [];
}

// `code` is the post/reel shortcode, empty for stories.
function parseCore(source: string, code = ""): ParseResult {
  const blobs = jsonBlobs(source);
  const t = source.trim();
  if (t[0] === "{" || t[0] === "[") {
    try {
      blobs.push(JSON.parse(t));
    } catch {
      /* not valid JSON */
    }
  }
  const nodes: Obj[] = [];
  blobs.forEach((b) => collectMedia(b, nodes));

  const children = new Set<Obj>();
  nodes.forEach((n) => childrenOf(n).forEach((c) => children.add(c)));
  const top = nodes.filter((n) => !children.has(n));
  const itemsOf = (n: Obj) => (childrenOf(n).length ? childrenOf(n).map((c: Obj) => toItem(c, n)) : [toItem(n)]);
  const codeOf = (n: Obj): string => n.code || n.shortcode || "";
  const userOf = (n: Obj): string => n.user?.username || n.owner?.username || "";
  const usable = (list: SourceItem[]) => list.filter((x) => x.video || x.image);
  const biggest = (hits: Obj[]) => hits.sort((a, b) => itemsOf(b).length - itemsOf(a).length)[0];

  if (code) {
    const hits = top.filter((n) => codeOf(n) === code);
    if (hits.length) {
      const main = biggest(hits);
      return { items: usable(itemsOf(main)), code, user: userOf(main), tags: mentionsOf(main) };
    }
  }

  // No usable link: if the data holds exactly one post, treat it as that post.
  const codes = [...new Set(top.map(codeOf).filter(Boolean))];
  if (codes.length === 1) {
    const main = biggest(top.filter((n) => codeOf(n) === codes[0]));
    return { items: usable(itemsOf(main)), code: codes[0], user: userOf(main), tags: mentionsOf(main) };
  }

  const seen = new Set<string>();
  const items: SourceItem[] = [];
  top.flatMap(itemsOf).forEach((it) => {
    const key = pathOf((it.video || it.image || { url: "" }).url);
    if (key && !seen.has(key)) {
      seen.add(key);
      items.push(it);
    }
  });
  if (items.length) return { items, code: "", user: "", tags: [] };

  const legacy = parseLegacy(source);
  if (legacy.length) return { items: legacy, code: "", user: "", tags: [] };
  return { items: fromMeta(source), code, user: "", tags: [] };
}

export function expiryOf(url: string): Date | null {
  try {
    const oe = new URL(url).searchParams.get("oe");
    return oe ? new Date(parseInt(oe, 16) * 1000) : null;
  } catch {
    return null;
  }
}

// Parses the page and adds every mention sticker found anywhere in the source to `tags`.
export function parseMedia(source: string, code = ""): ParseResult {
  const result = parseCore(source, code);
  if (!result.user) result.user = result.items.find((i) => i.user)?.user || "";
  const known = new Set(
    [...result.tags, ...result.items.flatMap((i) => i.mentions)].map((t) => t.username.toLowerCase())
  );
  for (const m of rawMentions(source)) {
    const k = m.username.toLowerCase();
    if (!known.has(k)) {
      known.add(k);
      result.tags.push(m);
    }
  }
  return result;
}
