// Instagram post URLs also exist with the account name in front:
//   https://www.instagram.com/<username>/p/<code>/   (also /reel/, /reels/, /tv/)
// They point at the same post as https://www.instagram.com/p/<code>/, so we reduce them to that form.

const USER_PREFIXED = /^\/([A-Za-z0-9._]+)\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)\/?$/;
// First segments that are real routes, not account names (e.g. /share/reel/<code>).
const NOT_AN_ACCOUNT = new Set(["p", "reel", "reels", "tv", "share", "stories", "explore", "accounts"]);

/** Returns a copy of the URL with any leading username removed from a post path; other URLs are unchanged. */
export function normalizePostUrl(input: URL): URL {
  const url = new URL(input.toString());
  const match = url.pathname.match(USER_PREFIXED);
  if (match && !NOT_AN_ACCOUNT.has(match[1].toLowerCase())) {
    url.pathname = `/${match[2]}/${match[3]}/`;
  }
  if (/^\/(p|reel|reels|tv)\//i.test(url.pathname)) {
    url.search = "";
    url.hash = "";
  }
  return url;
}
