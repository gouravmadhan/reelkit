"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

export default function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const isLibrary = pathname?.startsWith("/library");

  const navClass = (active: boolean) =>
    `inline-flex min-h-10 items-center rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
      active
        ? "bg-accent text-canvas"
        : "text-muted hover:bg-paper hover:text-ink"
    }`;

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        cache: "no-store",
      });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 py-5">
      <Link href="/" className="flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-accent">
        <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="var(--color-ink)" />
          <path d="M11 9.5v13l11-6.5z" fill="var(--color-paper)" />
        </svg>
        <span className="font-display text-xl text-ink">Reelkit</span>
      </Link>

      <div className="flex items-center gap-2">
        <nav aria-label="Primary navigation" className="flex items-center gap-1 rounded-xl border border-line bg-paper/70 p-1">
          <Link href="/" className={navClass(!isLibrary)}>
            Extractor
          </Link>
          <Link href="/library" className={navClass(Boolean(isLibrary))}>
            Media Library
          </Link>
        </nav>

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="inline-flex min-h-10 items-center rounded-xl border border-line bg-paper/70 px-3 py-2 text-xs font-medium text-muted transition-colors hover:border-ink hover:text-ink disabled:opacity-60 sm:text-sm"
          title="Lock Reelkit and sign out"
        >
          {loggingOut ? "Signing out…" : "Log out"}
        </button>
      </div>
    </header>
  );
}
