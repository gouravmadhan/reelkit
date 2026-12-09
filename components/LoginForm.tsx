"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function LoginForm({
  configured,
  nextPath,
}: {
  configured: boolean;
  nextPath: string;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!configured || loading) return;

    setError("");
    if (!password) {
      setError("Please enter the access password.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
        cache: "no-store",
      });

      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
      } | null;

      if (!response.ok || !data?.success) {
        setError(data?.error || "Incorrect password. Please try again.");
        return;
      }

      router.replace(nextPath || "/");
      router.refresh();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-line bg-paper p-6 shadow-sm sm:p-8">
      <div className="flex items-center gap-2.5">
        <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="var(--color-ink)" />
          <path d="M11 9.5v13l11-6.5z" fill="var(--color-paper)" />
        </svg>
        <span className="font-display text-xl text-ink">Reelkit</span>
      </div>

      <h1 className="font-display mt-6 text-3xl text-ink">Enter password</h1>
      <p className="mt-2 text-sm text-muted">
        This workspace is protected. Sign in once to keep this browser unlocked for 30 days.
      </p>

      {!configured && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-danger/30 bg-danger/10 p-3.5 text-sm text-danger"
        >
          Global password is not configured yet. Set <code>APP_PASSWORD</code> in Vercel (or{" "}
          <code>.env.local</code>) and restart/redeploy.
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <div>
          <label htmlFor="app-password" className="block text-sm font-medium text-ink">
            Password
          </label>
          <div className="relative mt-1.5">
            <input
              id="app-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              autoFocus
              disabled={!configured || loading}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter global password"
              className="h-12 w-full rounded-xl border border-line bg-canvas px-4 pr-16 text-base text-ink placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              disabled={!configured || loading}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink"
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!configured || loading}
          className="btn-primary h-12 w-full text-base"
        >
          {loading ? "Verifying…" : "Unlock Reelkit"}
        </button>
      </form>

      <p className="mt-4 text-xs text-muted">
        Sessions automatically expire after 30 days, after which you will be asked for the password again.
      </p>
    </div>
  );
}
