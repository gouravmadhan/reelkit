import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "reelkit_session";
export const SESSION_DURATION_SECONDS = 30 * 24 * 60 * 60; // 30 days

function getAppPassword(): string {
  return process.env.APP_PASSWORD || "";
}

export function isAppPasswordConfigured(): boolean {
  return getAppPassword().length > 0;
}

function getSigningKey(): Buffer {
  const password = getAppPassword();
  const explicitSecret = process.env.AUTH_SECRET?.trim() || "";
  // Binding the signing key to APP_PASSWORD ensures rotating APP_PASSWORD
  // immediately invalidates all previously issued 30-day browser sessions.
  return createHmac("sha256", explicitSecret || "reelkit-global-auth-v1")
    .update(`pw:${password}`)
    .digest();
}

function sha256Buffer(value: string): Buffer {
  return createHmac("sha256", "reelkit-pw-compare").update(value).digest();
}

export function verifyGlobalPassword(candidate: string): boolean {
  const expected = getAppPassword();
  if (!expected || !candidate) return false;
  return timingSafeEqual(sha256Buffer(candidate), sha256Buffer(expected));
}

export function createSessionToken(nowMs = Date.now()): {
  token: string;
  expiresAt: Date;
} {
  if (!isAppPasswordConfigured()) {
    throw new Error("APP_PASSWORD is not configured.");
  }

  const expiresAtMs = nowMs + SESSION_DURATION_SECONDS * 1000;
  const nonce = randomBytes(16).toString("hex");
  const payload = `${nowMs}.${expiresAtMs}.${nonce}`;
  const sig = createHmac("sha256", getSigningKey()).update(payload).digest("hex");

  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(expiresAtMs),
  };
}

export function verifySessionToken(
  token: string | undefined | null,
  nowMs = Date.now()
): { valid: boolean; expiresAtMs?: number } {
  if (!token || !isAppPasswordConfigured()) {
    return { valid: false };
  }

  const parts = token.split(".");
  if (parts.length !== 4) {
    return { valid: false };
  }

  const [issuedRaw, expiresRaw, nonce, sigHex] = parts;
  if (!issuedRaw || !expiresRaw || !nonce || !/^[0-9a-f]{64}$/i.test(sigHex)) {
    return { valid: false };
  }

  const issuedAtMs = Number(issuedRaw);
  const expiresAtMs = Number(expiresRaw);
  if (
    !Number.isFinite(issuedAtMs) ||
    !Number.isFinite(expiresAtMs) ||
    issuedAtMs > nowMs + 60_000 ||
    nowMs >= expiresAtMs
  ) {
    return { valid: false };
  }

  const payload = `${issuedRaw}.${expiresRaw}.${nonce}`;
  const expectedSig = createHmac("sha256", getSigningKey())
    .update(payload)
    .digest();
  const actualSig = Buffer.from(sigHex, "hex");

  if (expectedSig.length !== actualSig.length) {
    return { valid: false };
  }

  if (!timingSafeEqual(expectedSig, actualSig)) {
    return { valid: false };
  }

  return { valid: true, expiresAtMs };
}

export function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim().toLowerCase() === "https";
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

export function sanitizeNextPath(nextParam: string | null | undefined): string {
  if (!nextParam || typeof nextParam !== "string") return "/";
  const trimmed = nextParam.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/login")) {
    return "/";
  }
  return trimmed;
}
