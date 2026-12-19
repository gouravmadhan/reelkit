import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";
import { getSnapchatHistoryCollection, isMongoConfigured } from "@/lib/mongodb";
import { normalizeSnapchatUsername } from "@/lib/snapchat";

export const runtime = "nodejs";

const MAX_HISTORY_ENTRIES = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAuthenticated(request: NextRequest): boolean {
  return verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value).valid;
}

function historyResponse(usernames: string[]) {
  return NextResponse.json(
    { success: true, usernames },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

function historyError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

async function getUsernames(): Promise<string[]> {
  const collection = await getSnapchatHistoryCollection();
  const entries = await collection
    .find({})
    .sort({ updatedAt: -1 })
    .limit(MAX_HISTORY_ENTRIES)
    .project<{ username: string }>({ _id: 0, username: 1 })
    .toArray();
  return entries.map((entry) => entry.username);
}

export async function GET(request: NextRequest) {
  if (!isAuthenticated(request)) {
    return historyError("Authentication required. Sign in to view Snapchat history.", 401);
  }
  if (!isMongoConfigured()) {
    return historyError("MongoDB is not configured. Snapchat history cannot be saved.", 503);
  }

  try {
    return historyResponse(await getUsernames());
  } catch (error) {
    console.error("SNAPCHAT HISTORY READ ERROR", error);
    return historyError("Could not load Snapchat history from MongoDB.", 500);
  }
}

export async function POST(request: NextRequest) {
  if (!isAuthenticated(request)) {
    return historyError("Authentication required. Sign in to save Snapchat history.", 401);
  }
  if (!isMongoConfigured()) {
    return historyError("MongoDB is not configured. Snapchat history cannot be saved.", 503);
  }

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return historyError("Invalid Snapchat history request.", 400);
  }
  if (!isRecord(parsedBody)) {
    return historyError("Invalid Snapchat history request.", 400);
  }
  const body = parsedBody;

  const rawUsernames =
    typeof body.username === "string"
      ? [body.username]
      : Array.isArray(body.usernames)
        ? body.usernames
        : null;
  if (
    !rawUsernames ||
    rawUsernames.length === 0 ||
    rawUsernames.length > MAX_HISTORY_ENTRIES * 2 ||
    rawUsernames.some((username) => typeof username !== "string")
  ) {
    return historyError("Provide one or more valid Snapchat usernames.", 400);
  }

  const normalized: string[] = [];
  const seen = new Set<string>();
  try {
    for (const rawUsername of rawUsernames as string[]) {
      const username = normalizeSnapchatUsername(rawUsername);
      const key = username.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      normalized.push(username);
      if (normalized.length === MAX_HISTORY_ENTRIES) break;
    }
  } catch (error) {
    return historyError(
      error instanceof Error ? error.message : "Invalid Snapchat username.",
      400
    );
  }

  try {
    const collection = await getSnapchatHistoryCollection();
    const now = Date.now();
    for (const [index, username] of normalized.entries()) {
      const usernameLower = username.toLowerCase();
      const update = {
        $set: { username, updatedAt: new Date(now - index) },
        $setOnInsert: { usernameLower },
      };
      try {
        await collection.updateOne({ usernameLower }, update, { upsert: true });
      } catch (error) {
        if (
          !error ||
          typeof error !== "object" ||
          !("code" in error) ||
          error.code !== 11000
        ) {
          throw error;
        }
        await collection.updateOne({ usernameLower }, { $set: update.$set });
      }
    }

    const excess = await collection
      .find({})
      .sort({ updatedAt: -1 })
      .skip(MAX_HISTORY_ENTRIES)
      .project<{ usernameLower: string }>({ _id: 0, usernameLower: 1 })
      .toArray();
    if (excess.length) {
      await collection.deleteMany({
        usernameLower: { $in: excess.map((entry) => entry.usernameLower) },
      });
    }

    return historyResponse(await getUsernames());
  } catch (error) {
    console.error("SNAPCHAT HISTORY SAVE ERROR", error);
    return historyError("Could not save Snapchat history to MongoDB.", 500);
  }
}

export async function DELETE(request: NextRequest) {
  if (!isAuthenticated(request)) {
    return historyError("Authentication required. Sign in to delete Snapchat history.", 401);
  }
  if (!isMongoConfigured()) {
    return historyError("MongoDB is not configured. Snapchat history cannot be updated.", 503);
  }

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return historyError("Invalid Snapchat history request.", 400);
  }
  if (!isRecord(parsedBody)) {
    return historyError("Invalid Snapchat history request.", 400);
  }
  const body = parsedBody;

  let username: string | null = null;
  if (body.all !== true) {
    if (typeof body.username !== "string") {
      return historyError("Provide a username or confirm deleting all Snapchat history.", 400);
    }
    try {
      username = normalizeSnapchatUsername(body.username);
    } catch (error) {
      return historyError(
        error instanceof Error ? error.message : "Invalid Snapchat username.",
        400
      );
    }
  }

  try {
    const collection = await getSnapchatHistoryCollection();
    if (body.all === true) await collection.deleteMany({});
    else if (username) {
      await collection.deleteOne({ usernameLower: username.toLowerCase() });
    }
    return historyResponse(await getUsernames());
  } catch (error) {
    console.error("SNAPCHAT HISTORY DELETE ERROR", error);
    return historyError("Could not delete Snapchat history from MongoDB.", 500);
  }
}
