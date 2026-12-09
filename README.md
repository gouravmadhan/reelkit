# Reelkit

A small, single-page web app for saving photos, videos, Reels, stories, thumbnails and carousel images from Instagram. Paste a public link and fetch it, or paste a page's source to extract stories and posts from accounts you follow.

## Features

- **Paste link:** fetch a public post, Reel or video URL (no login). Share links such as `instagram.com/share/<code>` also work: the server requests the link without following the redirect, reads the `Location` header and continues with the real post address
- **Paste page source:** open the link's `view-source:` version while logged in to Instagram, copy the page, paste it, and extract stories, posts, Reels and carousels, including accounts you follow. Parsing happens in your browser
- Choose the quality of each video or photo from every version Instagram lists, or set highest/lowest for everything
- Tagged accounts are listed and can be copied
- Files are named after their post (for example `DgpZwj-EkIM-1.jpg`, `DgpZwj-EkIM-1-thumbnail.jpg`, or `username-code-1.mp4` when the username is known), so each post's downloads have distinct names
- Download individual photos, videos and Reels
- Download a video's thumbnail separately
- Carousel posts are split into individual items, each with its own download button, plus "Download all as ZIP"
- Download buttons are always visible (no hover needed); responsive on desktop, tablet and mobile
- Loading, error and success feedback; no database, storage, accounts or rate limiter

## Tech stack

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS v4 (system fonts, no external requests)
- JSZip (client-side ZIP of carousels)
- Next.js route handlers as Vercel serverless functions (no separate server)

## Project structure

```
app/
  layout.tsx              Metadata and root layout
  page.tsx                The single page
  globals.css             Theme tokens and button styles
  api/download/route.ts   POST: resolves a post URL to a list of media
  api/download/file/route.ts  GET: streams a media file as a download
components/
  Workspace.tsx           Tabs: Paste link / Paste page source
  Downloader.tsx          Link fetch flow, results, ZIP
  MediaCard.tsx           Card for link-fetched media
  SourceExtractor.tsx     Page-source flow, quality choice, tagged accounts, ZIP
  SourceCard.tsx          Card for page-source media
lib/
  media.ts                Shared types, download helpers, file-type check
  filename.ts             File naming from username / post code
  pagesource.ts           Page-source parser (stories, posts, Reels, carousels)
  instagram/
    resilient.ts          Primary extractor (crawler, embed and GraphQL strategies)
    direct.ts             Fallback extractor, also used to refresh expired links
    extract.ts            Validation + short cache around direct.ts
    share.ts              Resolves /share/... links to the real post URL
next.config.ts            SPA fallback redirect to "/"
vercel.json               Framework preset
```

## Prerequisites

- Node.js 20.9 or newer (22 recommended)
- npm

## Local setup

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Environment variables

None are required. The app has no database, storage or third-party API keys.

## Production build

```bash
npm run build
npm start
```

`npm run lint` runs ESLint.

## Deploy to Vercel

1. Push this project to a GitHub, GitLab or Bitbucket repository.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Leave the detected **Next.js** framework preset, build command (`next build`) and output settings as they are.
4. No environment variables are needed. Click **Deploy**.
5. Open the deployment URL and test with a public post.

Alternatively, with the CLI: `npm i -g vercel && vercel --prod`.

### Vercel notes

- `/api/download` sets `maxDuration = 30` and `/api/download/file` sets `maxDuration = 60`. Hobby supports up to 60s everywhere, and up to 300s when Fluid compute is enabled.
- File downloads are streamed through the function, not buffered, so they are not subject to the 4.5 MB buffered-response limit.
- Instagram sometimes blocks requests from datacenter IP ranges, which includes Vercel. If a public post that works locally fails after deploying, this is the likely cause. It is a property of Instagram, not of the code.

## Notes

The link fetch works for public posts only. The page-source method uses what your own logged-in browser can see, and its file links expire (typically within a day), so download soon after pasting. Respect creators' rights when you reuse their work.
