import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  normalizeSnapchatShareUrl,
  normalizeSnapchatUsername,
  parseSnapchatProfilePage,
  snapchatUsernameFromProfilePage,
} from "@/lib/snapchat";

export const runtime = "nodejs";
export const maxDuration = 30;

const PROFILE_TIMEOUT_MS = 20_000;
const MAX_PROFILE_RESPONSE_BYTES = 5 * 1024 * 1024;
const SNAPCHAT_HOSTS = new Set(["snapchat.com", "www.snapchat.com"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function fetchSnapchatPage(
  initialUrl: string,
  signal: AbortSignal
): Promise<{ response: Response; finalUrl: string }> {
  let current = new URL(initialUrl);

  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await fetch(current, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "manual",
      cache: "no-store",
      signal,
    });

    if (!REDIRECT_STATUSES.has(response.status)) {
      return { response, finalUrl: current.toString() };
    }

    const location = response.headers.get("location");
    if (!location) throw new Error("Snapchat returned a redirect without a destination.");
    const destination = new URL(location, current);
    if (
      destination.protocol !== "https:" ||
      !SNAPCHAT_HOSTS.has(destination.hostname.toLowerCase()) ||
      destination.username ||
      destination.password ||
      destination.port
    ) {
      throw new Error("Snapchat's short link redirected to an unsupported destination.");
    }
    current = destination;
  }

  throw new Error("Snapchat's short link redirected too many times.");
}

function usernameFromProfilePath(rawUrl: string): string | null {
  try {
    const match = new URL(rawUrl).pathname.match(/^\/(?:@|add\/)([^/]+)(?:\/|$)/i);
    if (!match) return null;
    return normalizeSnapchatUsername(decodeURIComponent(match[1]));
  } catch {
    return null;
  }
}

function responseError(response: Response): { error: string; status: number } {
  if (response.status === 404) {
    return { error: "That Snapchat profile or short link could not be found.", status: 404 };
  }
  if (response.status === 403 || response.status === 429) {
    return {
      error: "Snapchat is blocking or rate-limiting this request. Try again later.",
      status: 502,
    };
  }
  return {
    error: `Snapchat returned HTTP ${response.status}. The profile may be unavailable.`,
    status: 502,
  };
}

async function readProfileHtml(response: Response): Promise<string> {
  const declaredLength = Number.parseInt(response.headers.get("content-length") || "", 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_PROFILE_RESPONSE_BYTES) {
    throw new Error("Snapchat returned an unexpectedly large profile response.");
  }
  const html = await response.text();
  if (new TextEncoder().encode(html).byteLength > MAX_PROFILE_RESPONSE_BYTES) {
    throw new Error("Snapchat returned an unexpectedly large profile response.");
  }
  return html;
}

export async function POST(request: Request) {
  const requestId = randomUUID();
  try {
    let body: { input?: unknown };
    try {
      body = (await request.json()) as { input?: unknown };
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }

    if (typeof body.input !== "string" || body.input.length > 500) {
      return NextResponse.json(
        { error: "Enter a Snapchat username or profile URL." },
        { status: 400 }
      );
    }

    const shareUrl = normalizeSnapchatShareUrl(body.input);
    let username: string | null = null;
    if (!shareUrl) {
      try {
        username = normalizeSnapchatUsername(body.input);
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Invalid Snapchat username." },
          { status: 400 }
        );
      }
    }

    const signal = AbortSignal.timeout(PROFILE_TIMEOUT_MS);
    try {
      if (shareUrl) {
        const shared = await fetchSnapchatPage(shareUrl, signal);
        if (!shared.response.ok) {
          const failure = responseError(shared.response);
          return NextResponse.json(
            { ...failure, requestId },
            { status: failure.status, headers: { "Cache-Control": "no-store" } }
          );
        }

        const sharedHtml = await readProfileHtml(shared.response);
        username =
          snapchatUsernameFromProfilePage(sharedHtml) ||
          usernameFromProfilePath(shared.finalUrl);
        if (!username) {
          return NextResponse.json(
            {
              error: "That Snapchat short link did not resolve to a recognizable public profile.",
              requestId,
            },
            { status: 502, headers: { "Cache-Control": "no-store" } }
          );
        }
      }
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      return NextResponse.json(
        {
          error: timedOut
            ? "Snapchat took too long to respond. Please try again."
            : error instanceof Error
              ? error.message
              : "Could not connect to Snapchat. Check your connection and try again.",
          requestId,
        },
        { status: timedOut ? 504 : 502 }
      );
    }

    if (!username) {
      return NextResponse.json(
        { error: "Could not resolve a Snapchat username from that input.", requestId },
        { status: 400 }
      );
    }

    const profileUrl = `https://www.snapchat.com/@${encodeURIComponent(username)}`;
    let response: Response;
    try {
      ({ response } = await fetchSnapchatPage(profileUrl, signal));
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      return NextResponse.json(
        {
          error: timedOut
            ? "Snapchat took too long to respond. Please try again."
            : error instanceof Error
              ? error.message
              : "Could not connect to Snapchat. Check your connection and try again.",
          requestId,
        },
        { status: timedOut ? 504 : 502 }
      );
    }

    if (!response.ok) {
      const failure = responseError(response);
      return NextResponse.json(
        { ...failure, requestId },
        { status: failure.status, headers: { "Cache-Control": "no-store" } }
      );
    }

    const html = await readProfileHtml(response);

    const result = parseSnapchatProfilePage(html, username);
    return NextResponse.json(
      { success: true, result, requestId },
      {
        status: 200,
        headers: { "Cache-Control": "no-store", "X-Request-Id": requestId },
      }
    );
  } catch (error) {
    console.error("SNAPCHAT EXTRACTION ERROR", { requestId, error });
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Snapchat returned an invalid response. Please try again later.",
        requestId,
      },
      { status: 502, headers: { "Cache-Control": "no-store", "X-Request-Id": requestId } }
    );
  }
}
