import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StoredMediaType } from "@/lib/media-types";

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl: string;
}

const globalForR2 = globalThis as unknown as {
  __reelkitR2Client?: { signature: string; client: S3Client };
};

function readR2Env(): R2Config {
  return {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || "",
    accessKeyId: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID?.trim() || "",
    secretAccessKey: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY?.trim() || "",
    bucketName: process.env.CLOUDFLARE_R2_BUCKET_NAME?.trim() || "",
    publicUrl: (process.env.CLOUDFLARE_R2_PUBLIC_URL?.trim() || "").replace(/\/+$/, ""),
  };
}

export function getR2ConfigStatus(): {
  configured: boolean;
  missing: string[];
  hasPublicUrl: boolean;
} {
  const cfg = readR2Env();
  const missing: string[] = [];
  if (!cfg.accountId) missing.push("CLOUDFLARE_ACCOUNT_ID");
  if (!cfg.accessKeyId) missing.push("CLOUDFLARE_R2_ACCESS_KEY_ID");
  if (!cfg.secretAccessKey) missing.push("CLOUDFLARE_R2_SECRET_ACCESS_KEY");
  if (!cfg.bucketName) missing.push("CLOUDFLARE_R2_BUCKET_NAME");
  return {
    configured: missing.length === 0,
    missing,
    hasPublicUrl: Boolean(cfg.publicUrl),
  };
}

function requireR2Config(): R2Config {
  const cfg = readR2Env();
  const status = getR2ConfigStatus();
  if (!status.configured) {
    throw new Error(
      `Cloudflare R2 is not configured. Missing: ${status.missing.join(", ")}.`
    );
  }
  return cfg;
}

function getR2Client(cfg: R2Config): S3Client {
  const signature = `${cfg.accountId}:${cfg.accessKeyId}:${cfg.bucketName}`;
  if (globalForR2.__reelkitR2Client?.signature === signature) {
    return globalForR2.__reelkitR2Client.client;
  }

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  globalForR2.__reelkitR2Client = { signature, client };
  return client;
}

export function buildR2ObjectKey(
  mediaType: StoredMediaType,
  filename: string,
  canonicalKey: string
): string {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const shortHash = canonicalKey.slice(0, 12);
  const safeName = filename.replace(/[^A-Za-z0-9._-]+/g, "_");
  return `reelkit/${mediaType}/${year}/${month}/${shortHash}-${safeName}`;
}

export function buildR2ReferenceUrl(key: string): string {
  const cfg = requireR2Config();
  if (cfg.publicUrl) {
    return `${cfg.publicUrl}/${key}`;
  }
  return `https://${cfg.accountId}.r2.cloudflarestorage.com/${cfg.bucketName}/${key}`;
}

export async function uploadStreamToR2(options: {
  key: string;
  body: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength?: number;
  metadata?: Record<string, string>;
}): Promise<void> {
  const cfg = requireR2Config();
  const client = getR2Client(cfg);
  // Convert Web ReadableStream to Node Readable for bounded-memory multipart upload.
  const nodeStream = Readable.fromWeb(
    options.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>
  );

  const upload = new Upload({
    client,
    params: {
      Bucket: cfg.bucketName,
      Key: options.key,
      Body: nodeStream,
      ContentType: options.contentType,
      ...(options.contentLength && options.contentLength > 0
        ? { ContentLength: options.contentLength }
        : {}),
      Metadata: options.metadata,
    },
    queueSize: 3,
    partSize: 8 * 1024 * 1024,
    leavePartsOnError: false,
  });

  await upload.done();
}

export async function createPresignedR2Url(
  key: string,
  options?: {
    expiresInSeconds?: number;
    downloadFilename?: string;
    inlineMimeType?: string;
  }
): Promise<string> {
  const cfg = requireR2Config();
  const client = getR2Client(cfg);

  const safeDownloadName = options?.downloadFilename
    ?.replace(/["\\\r\n]/g, "_")
    .trim();

  const command = new GetObjectCommand({
    Bucket: cfg.bucketName,
    Key: key,
    ...(safeDownloadName
      ? { ResponseContentDisposition: `attachment; filename="${safeDownloadName}"` }
      : {}),
    ...(options?.inlineMimeType
      ? { ResponseContentType: options.inlineMimeType }
      : {}),
  });

  return getSignedUrl(client, command, {
    expiresIn: options?.expiresInSeconds ?? 3600,
  });
}

export async function getR2ObjectStream(
  key: string
): Promise<{ body: ReadableStream<Uint8Array>; contentLength?: number }> {
  const cfg = requireR2Config();
  const client = getR2Client(cfg);
  const response = await client.send(
    new GetObjectCommand({
      Bucket: cfg.bucketName,
      Key: key,
    })
  );

  if (!response.Body) {
    throw new Error("Cloudflare R2 returned an empty media object.");
  }

  return {
    body: response.Body.transformToWebStream(),
    ...(response.ContentLength !== undefined
      ? { contentLength: response.ContentLength }
      : {}),
  };
}

export async function deleteObjectFromR2(key: string): Promise<void> {
  const cfg = requireR2Config();
  const client = getR2Client(cfg);

  await client.send(
    new DeleteObjectCommand({
      Bucket: cfg.bucketName,
      Key: key,
    })
  );
}

export async function deleteObjectsFromR2(keys: string[]): Promise<{
  deletedKeys: string[];
  failedKeys: string[];
}> {
  if (!keys.length) return { deletedKeys: [], failedKeys: [] };

  const cfg = requireR2Config();
  const client = getR2Client(cfg);
  const deletedKeys: string[] = [];
  const failedKeys: string[] = [];

  const BATCH_SIZE = 1000;
  for (let i = 0; i < keys.length; i += BATCH_SIZE) {
    const batch = keys.slice(i, i + BATCH_SIZE);
    try {
      const response = await client.send(
        new DeleteObjectsCommand({
          Bucket: cfg.bucketName,
          Delete: {
            Objects: batch.map((Key) => ({ Key })),
            Quiet: false,
          },
        })
      );
      const failedSet = new Set(
        (response.Errors ?? [])
          .map((err) => err.Key)
          .filter((key): key is string => Boolean(key))
      );
      for (const key of batch) {
        if (failedSet.has(key)) failedKeys.push(key);
        else deletedKeys.push(key);
      }
    } catch {
      // Fallback to bounded-concurrency single-object deletes if batch DeleteObjects is rejected.
      const CONCURRENCY = 10;
      for (let j = 0; j < batch.length; j += CONCURRENCY) {
        const slice = batch.slice(j, j + CONCURRENCY);
        const results = await Promise.allSettled(
          slice.map((key) =>
            client.send(new DeleteObjectCommand({ Bucket: cfg.bucketName, Key: key }))
          )
        );
        results.forEach((res, idx) => {
          const key = slice[idx];
          if (res.status === "fulfilled") deletedKeys.push(key);
          else failedKeys.push(key);
        });
      }
    }
  }

  return { deletedKeys, failedKeys };
}
