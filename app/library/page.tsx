import type { Metadata } from "next";
import AppHeader from "@/components/AppHeader";
import MediaLibrary from "@/components/MediaLibrary";

export const metadata: Metadata = {
  title: "Media Library — Reelkit",
  description:
    "Browse, search, filter, download, and manage Instagram and Snapchat media stored in Cloudflare R2.",
};

export default function LibraryPage() {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 sm:px-6">
      <AppHeader />

      <main className="flex-1 pb-16 pt-4 sm:pt-8">
        <h1 className="font-display text-3xl leading-[1.15] text-ink sm:text-5xl">
          Media Library
        </h1>
        <p className="mt-3 max-w-2xl text-base text-muted sm:text-lg">
          Upload photos and videos from your device, or access saved Instagram and Snapchat media stored in Cloudflare R2.
        </p>

        <div className="mt-6">
          <MediaLibrary />
        </div>
      </main>

      <footer className="border-t border-line py-6 text-sm text-muted">
        Respect creators&rsquo; rights when you reuse their work.
      </footer>
    </div>
  );
}
