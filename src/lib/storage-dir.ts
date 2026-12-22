import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getStore } from "@netlify/blobs";

let cachedDataDir: string | null = null;

export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT ||
      process.env.VERCEL
  );
}

/**
 * Returns a strongly-consistent Netlify Blob store when deployed on Netlify,
 * or null in local / non-Netlify environments.
 */
export function getNetlifyBlobStore(storeName: string) {
  const hasBlobsContext = Boolean(
    (globalThis as unknown as { netlifyBlobsContext?: unknown }).netlifyBlobsContext ||
      process.env.NETLIFY_BLOBS_CONTEXT ||
      (process.env.NETLIFY_SITE_ID && process.env.NETLIFY_API_TOKEN)
  );
  if (!hasBlobsContext) return null;

  try {
    if (process.env.NETLIFY_SITE_ID && process.env.NETLIFY_API_TOKEN) {
      return getStore({
        name: storeName,
        consistency: "strong",
        siteID: process.env.NETLIFY_SITE_ID,
        token: process.env.NETLIFY_API_TOKEN,
      });
    }
    return getStore({
      name: storeName,
      consistency: "strong",
    });
  } catch (err) {
    console.warn("Netlify Blobs unavailable, falling back to local filesystem:", err);
    return null;
  }
}

/**
 * Returns a writable data directory for SQLite, session secrets, and receipt uploads.
 * Uses `./data` locally when writable, and falls back to `os.tmpdir()` on read-only
 * serverless bundles such as Netlify Functions / AWS Lambda.
 */
export function resolveDataDir(): string {
  if (cachedDataDir) return cachedDataDir;

  if (process.env.BACHELORMATE_DATA_DIR) {
    const customDir = path.resolve(process.env.BACHELORMATE_DATA_DIR);
    fs.mkdirSync(customDir, { recursive: true });
    cachedDataDir = customDir;
    return customDir;
  }

  if (!isServerlessRuntime()) {
    const localDir = path.join(process.cwd(), "data");
    try {
      fs.mkdirSync(localDir, { recursive: true });
      fs.accessSync(localDir, fs.constants.W_OK);
      cachedDataDir = localDir;
      return localDir;
    } catch {
      // Bundle root is read-only; fall through to OS temp directory.
    }
  }

  const tmpDir = path.join(os.tmpdir(), "bachelormate-data");
  fs.mkdirSync(tmpDir, { recursive: true });
  cachedDataDir = tmpDir;
  return tmpDir;
}
