# Reelkit

A web app for extracting and saving photos, videos, Reels, stories, Spotlight videos, thumbnails and carousel images from Instagram and Snapchat — with optional permanent **Cloudflare R2** cloud storage, **MongoDB** metadata tracking, and a dedicated **Media Library**.

## Features

- **Paste link:** fetch a public post, Reel or video URL (no login). Share links such as `instagram.com/share/<code>` also work: the server requests the link without following the redirect, reads the `Location` header and continues with the real post address
- **Paste page source:** open the link's `view-source:` version while logged in to Instagram, copy the page, paste it, and extract stories, posts, Reels and carousels, including accounts you follow. Parsing happens in your browser
- **Snapchat profiles:** paste a Snapchat username, `snapchat.com/add/<username>`, or Snapchat `snapchat.com/t/<token>` short link to extract public profile metadata, current Stories, Spotlight videos, and Story Highlights from Snapchat's structured profile response. Unique username-only extraction history is stored in MongoDB
- Choose the quality of each video or photo from every version Instagram lists, or set highest/lowest for everything
- Tagged accounts are listed and can be copied
- Files are named after their post (for example `DgpZwj-EkIM-1.jpg`, `DgpZwj-EkIM-1-thumbnail.jpg`, or `username-code-1.mp4` when the username is known), so each post's downloads have distinct names
- Download individual photos, videos, Reels, and thumbnails, or download carousels as a ZIP
- **Upload directly to Cloudflare R2:** select multiple Instagram or Snapchat images and videos and upload them together, with per-item progress and results. Instagram video thumbnails and Snapchat thumbnails remain independent manual uploads
- **Duplicate detection:** automatically detects media already stored in R2 and prevents redundant uploads
- **Media Library (`/library`):** upload multiple photos and videos from your device, browse, preview, search, filter by source, category, or media type, sort, download directly from R2, or delete items from both R2 and MongoDB
- Loading, error and success feedback; responsive across desktop, tablet and mobile

On Android Chrome, open the deployed site over HTTPS and choose **Install app** from the browser menu to launch Reelkit without the browser address bar. If you installed it before standalone support was added, remove the existing shortcut and install it again.

## Tech stack

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS v4 (system fonts, no external requests)
- JSZip (client-side ZIP of carousels)
- Cloudflare R2 via `@aws-sdk/client-s3`, `@aws-sdk/lib-storage`, and `@aws-sdk/s3-request-presigner`
- MongoDB via official `mongodb` Node.js driver

## Project structure

```
app/
  layout.tsx                     Metadata and root layout
  manifest.ts                    Standalone PWA manifest
  page.tsx                       Extractor page (/)
  library/page.tsx               Media Library page (/library)
  globals.css                    Theme tokens and button styles
  api/download/route.ts          POST: resolves a post URL to a list of media
  api/snapchat/extract/route.ts  POST: fetches a public Snapchat profile and parses its structured media
  api/download/file/route.ts     GET: streams a media file as a download
  api/media/route.ts             GET: lists, searches, and filters stored media
  api/media/upload/route.ts      POST: validates & streams media directly to R2 + saves metadata
  api/media/upload-file/route.ts POST: streams direct photo/video uploads to R2 + saves metadata
  api/media/check/route.ts       POST: checks which extracted items are already in R2
  api/media/[id]/route.ts        DELETE: deletes media from R2 and MongoDB
  api/media/[id]/file/route.ts   GET: redirects to presigned/public R2 URL for preview/download
components/
  AppHeader.tsx                  Shared header & navigation (Extractor / Media Library)
  Workspace.tsx                  Tabs: Paste link / Paste page source
  Downloader.tsx                 Link fetch flow, results, ZIP
  MediaCard.tsx                  Card for link-fetched media + R2 upload actions
  BulkR2UploadBar.tsx            Shared media selection and bulk R2 upload actions
  SourceExtractor.tsx            Page-source flow, quality choice, tagged accounts, ZIP
  SourceCard.tsx                 Card for page-source media + R2 upload actions
  R2UploadActions.tsx            Independent R2 upload controls & status indicator
  MediaLibrary.tsx               Searchable, filterable Media Library + lightbox preview
  SnapchatExtractor.tsx          Snapchat profile extraction, categorization, history, and R2 actions
lib/
  media.ts                       Shared types, download helpers, file-type check
  media-types.ts                 R2/MongoDB DTO types and formatting helpers
  media-validation.ts            URL allowlist, magic-byte sniffing, canonical key, sanitization
  media-serializer.ts            Maps MongoDB docs to safe client DTOs with preview/download URLs
  mongodb.ts                     MongoDB connection pool singleton & index setup
  r2.ts                          Cloudflare R2 S3 client, multipart stream upload, presigner, delete
  r2-client.ts                   Browser API helpers for /api/media/upload and /api/media/check
  filename.ts                    File naming from username / post code
  pagesource.ts                  Page-source parser (stories, posts, Reels, carousels)
  snapchat.ts                    Snapchat profile URL validation and JSON-LD media parsing
  instagram/
    resilient.ts                 Primary extractor (crawler, embed and GraphQL strategies)
    direct.ts                    Fallback extractor, also used to refresh expired links
    extract.ts                   Validation + short cache around direct.ts
    share.ts                     Resolves /share/... links to the real post URL
public/                           PWA install icons
next.config.ts                   Unknown-path fallback redirect (preserves / and /library)
vercel.json                      Framework preset
```

## Prerequisites

- Node.js 20.9 or newer (22+ recommended)
- npm
- A Cloudflare account with an R2 bucket and API token (Object Read & Write permissions)
- A MongoDB database (e.g. MongoDB Atlas free/shared cluster or self-hosted MongoDB)

## Local setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your credentials:
   ```bash
   cp .env.example .env.local
   ```
3. Start the dev server:
   ```bash
   npm run dev
   ```
   Open http://localhost:3000 (and http://localhost:3000/library for the Media Library).

> **Note:** Existing Instagram extraction and local downloads continue to work even if R2/MongoDB variables are not set.

## Environment variables

```env
APP_PASSWORD=your-strong-global-password                # Required to unlock the app (30-day browser session)
AUTH_SECRET=                                            # Optional extra signing secret

CLOUDFLARE_ACCOUNT_ID=your-cloudflare-account-id
CLOUDFLARE_R2_ACCESS_KEY_ID=your-r2-access-key-id
CLOUDFLARE_R2_SECRET_ACCESS_KEY=your-r2-secret-access-key
CLOUDFLARE_R2_BUCKET_NAME=your-r2-bucket-name
CLOUDFLARE_R2_PUBLIC_URL=https://media.yourdomain.com   # Optional; leave blank for private bucket presigned URLs
R2_MAX_FILE_SIZE_MB=500                                # Optional; default 500 MB

MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB_NAME=reelkit                                # Optional; default "reelkit"
```

## Cloudflare R2 Setup & CORS Policy

1. In the **Cloudflare Dashboard → R2 Object Storage**, create a bucket (e.g., `reelkit-media`).
2. Create an **R2 API Token** with **Object Read & Write** scoped to your bucket. Copy the Access Key ID, Secret Access Key, and your Account ID.
3. *(Optional)* Connect a custom domain (recommended for fast CDN previews) and set `CLOUDFLARE_R2_PUBLIC_URL`. If you prefer keeping the bucket private, leave `CLOUDFLARE_R2_PUBLIC_URL` empty — Reelkit automatically generates short-lived presigned GET URLs on the backend.
4. Configure a CORS policy on the R2 bucket (**Settings → CORS Policy**) allowing `GET` and `HEAD` from your app origin (replace `https://your-app-domain.com` with your deployed domain and `http://localhost:3000` for local dev):

```json
[
  {
    "AllowedOrigins": [
      "http://localhost:3000",
      "https://your-app-domain.com"
    ],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "Content-Type"],
    "ExposeHeaders": ["Content-Length", "Content-Range", "Content-Type", "ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

## Architecture & Deployment (Next.js + MongoDB + R2 vs Cloudflare Workers)

### Recommended Production Architecture

Keep the **existing unified Next.js (React + Node.js Route Handlers)** architecture paired with **MongoDB** and **Cloudflare R2**, deployed on a Node.js-capable host (such as **Vercel**, **Railway**, **Render**, **Fly.io**, or Docker):

- **Why not rewrite the backend to Cloudflare Workers?**
  - The official `mongodb` Node.js driver relies on standard Node TCP sockets and persistent connection pooling; Cloudflare Workers requires Hyperdrive/TCP workarounds or HTTP proxies (MongoDB deprecated Atlas Data API), adding friction with zero benefit here.
  - Video uploads stream straight from Instagram CDN through Node.js `Readable` + `@aws-sdk/lib-storage` multipart upload (`partSize: 8 MB`, bounded ~24 MB RAM) directly to R2. Node.js Route Handlers handle multi-minute video streams natively without hitting Workers CPU/memory limits.
  - Keeping Next.js preserves all existing Instagram extraction, SSRF validation, caching, and zero-rewrite deployment.

### Production build

```bash
npm run build
npm start
```

`npm run lint` runs ESLint.

## Deploy to Vercel

1. Push this project to a GitHub, GitLab or Bitbucket repository.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Add the environment variables (`APP_PASSWORD`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_R2_ACCESS_KEY_ID`, `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, `CLOUDFLARE_R2_BUCKET_NAME`, `CLOUDFLARE_R2_PUBLIC_URL`, `MONGODB_URI`, `MONGODB_DB_NAME`).
4. Click **Deploy** and test signing in with `APP_PASSWORD` (your browser stays signed in for 30 days before auto-logout), extraction, R2 upload, and `/library`.

## Notes

The link fetch works for public posts only. The page-source method uses what your own logged-in browser can see, and its file links expire (typically within a day) — uploading them to Cloudflare R2 stores them permanently in your Media Library. Respect creators' rights when you reuse their work.
