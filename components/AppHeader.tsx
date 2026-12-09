"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export default function AppHeader() {
  const pathname = usePathname();
  const isLibrary = pathname?.startsWith("/library");

  const navClass = (active: boolean) =>
    `inline-flex min-h-10 items-center rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
      active
        ? "bg-accent text-canvas"
        : "text-muted hover:bg-paper hover:text-ink"
    }`;

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 py-5">
      <Link href="/" className="flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-accent">
        <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="var(--color-ink)" />
          <path d="M11 9.5v13l11-6.5z" fill="var(--color-paper)" />
        </svg>
        <span className="font-display text-xl text-ink">Reelkit</span>
      </Link>

      <nav aria-label="Primary navigation" className="flex items-center gap-1 rounded-xl border border-line bg-paper/70 p-1">
        <Link href="/" className={navClass(!isLibrary)}>
          Extractor
        </Link>
        <Link href="/library" className={navClass(Boolean(isLibrary))}>
          Media Library
        </Link>
      </nav>
    </header>
  );
}
