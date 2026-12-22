import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { apiError, requireAuth } from "@/lib/auth";
import { getNetlifyBlobStore, resolveDataDir } from "@/lib/storage-dir";

const MIME_MAP: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  pdf: "application/pdf",
};

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  const { path: segments } = await context.params;
  const relPath = segments.join("/");
  const ext = relPath.split(".").pop()?.toLowerCase() ?? "";
  const contentType = MIME_MAP[ext] ?? "application/octet-stream";

  const blobStore = getNetlifyBlobStore("bachelormate-uploads");
  if (blobStore) {
    const ab = await blobStore.get(relPath, {
      type: "arrayBuffer",
      consistency: "strong",
    });
    if (!ab) {
      return apiError("File not found.", 404);
    }
    return new NextResponse(ab, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=3600",
      },
    });
  }

  const uploadsRoot = path.resolve(resolveDataDir(), "uploads");
  const target = path.resolve(uploadsRoot, ...segments);

  if (!target.startsWith(uploadsRoot + path.sep) || !fs.existsSync(target)) {
    return apiError("File not found.", 404);
  }

  const data = fs.readFileSync(target);

  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
