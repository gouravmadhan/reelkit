import { NextResponse } from "next/server";
import {
  createSessionToken,
  isAppPasswordConfigured,
  isHttpsRequest,
  SESSION_COOKIE_NAME,
  SESSION_DURATION_SECONDS,
  verifyGlobalPassword,
} from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!isAppPasswordConfigured()) {
      return NextResponse.json(
        {
          error:
            "Global application password is not configured. Set APP_PASSWORD in your environment variables.",
        },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      password?: unknown;
    } | null;

    const password = typeof body?.password === "string" ? body.password : "";
    if (!password) {
      return NextResponse.json(
        { error: "Please enter the password." },
        { status: 400 }
      );
    }

    if (!verifyGlobalPassword(password)) {
      // Brief constant delay to slow brute-force attempts.
      await new Promise((resolve) => setTimeout(resolve, 250));
      return NextResponse.json(
        { error: "Incorrect password. Please try again." },
        { status: 401 }
      );
    }

    const { token, expiresAt } = createSessionToken();
    const response = NextResponse.json(
      {
        success: true,
        expiresAt: expiresAt.toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsRequest(request),
      path: "/",
      maxAge: SESSION_DURATION_SECONDS,
      expires: expiresAt,
    });

    return response;
  } catch (error) {
    console.error("AUTH LOGIN ERROR:", error);
    return NextResponse.json(
      { error: "Unable to sign in right now. Please try again." },
      { status: 500 }
    );
  }
}
