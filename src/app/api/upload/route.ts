import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { apiError, apiOk, requireAuth } from "@/lib/auth";
import { getNetlifyBlobStore, resolveDataDir } from "@/lib/storage-dir";

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireAuth();
  if (errorResponse) return errorResponse;

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const folder =
      String(formData.get("folder") ?? "general").replace(/[^a-z0-9_-]/gi, "") ||
      "general";

    if (!(file instanceof File)) {
      return apiError("No file provided.", 400);
    }

    if (file.size > 5 * 1024 * 1024) {
      return apiError("File size must be under 5 MB.", 400);
    }

    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "application/pdf",
    ];
    if (!allowed.includes(file.type)) {
      return apiError("Only JPG, PNG, WebP, GIF, or PDF receipts are allowed.", 400);
    }

    const ext = file.name.split(".").pop()?.replace(/[^a-z0-9]/gi, "") || "bin";
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const relPath = `${folder}/${ctx.userId}/${filename}`;
    const arrayBuffer = await file.arrayBuffer();
    const blobStore = getNetlifyBlobStore("bachelormate-uploads");
    if (blobStore) {
      await blobStore.set(relPath, arrayBuffer);
    } else {
      const destPath = path.join(resolveDataDir(), "uploads", folder, ctx.userId, filename);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, Buffer.from(arrayBuffer));
    }

    return apiOk({ url: `/api/uploads/${relPath}`, path: relPath }, 201);
  } catch (err) {
    console.error("Upload error:", err);
    return apiError("Failed to upload receipt.", 500);
  }
}
