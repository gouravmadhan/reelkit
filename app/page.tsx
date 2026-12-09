import AppHeader from "@/components/AppHeader";
import Workspace from "@/components/Workspace";

export default function Home() {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-4 sm:px-6">
      <AppHeader />

      <main className="flex-1 pb-16 pt-6 sm:pt-12">
        <h1 className="font-display max-w-2xl text-4xl leading-[1.1] text-ink sm:text-6xl">
          Save Instagram photos, videos and Reels.
        </h1>
        <p className="mt-4 max-w-xl text-lg text-muted">
          Paste a link to a public post, Reel or share link. Download each photo, video or thumbnail on its own,
          or grab a whole carousel as a ZIP. For stories and accounts you follow, paste the page source instead.
        </p>

        <div className="mt-8">
          <Workspace />
        </div>
      </main>

      <footer className="border-t border-line py-6 text-sm text-muted">
        Respect creators&rsquo; rights when you reuse their work.
      </footer>
    </div>
  );
}
