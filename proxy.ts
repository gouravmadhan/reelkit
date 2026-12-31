import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  sanitizeNextPath,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/auth";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const rawToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = verifySessionToken(rawToken);

  if (pathname === "/login") {
    if (session.valid) {
      const target = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
      return NextResponse.redirect(new URL(target, request.url));
    }
    return NextResponse.next();
  }

  if (pathname === "/api/auth/login" || pathname === "/api/auth/logout") {
    return NextResponse.next();
  }

  if (session.valid) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    const response = NextResponse.json(
      { error: "Authentication required. Your 30-day session has expired or you are signed out." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
    if (rawToken) {
      response.cookies.delete(SESSION_COOKIE_NAME);
    }
    return response;
  }

  const loginUrl = new URL("/login", request.url);
  if (pathname && pathname !== "/") {
    loginUrl.searchParams.set("next", `${pathname}${search}`);
  }

  const response = NextResponse.redirect(loginUrl);
  if (rawToken) {
    response.cookies.delete(SESSION_COOKIE_NAME);
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|icon\\.svg|favicon\\.ico|manifest\\.webmanifest|icon-192\\.png|icon-512\\.png|api/media/upload-file).*)",
  ],
};
