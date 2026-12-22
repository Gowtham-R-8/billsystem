"use client";

import { useState } from "react";
import { Upload, CheckCircle2, X, Loader2 } from "lucide-react";

interface ReceiptUploadProps {
  folder: string;
  value: string;
  onChange: (url: string) => void;
  label?: string;
}

export function ReceiptUpload({
  folder,
  value,
  onChange,
  label = "Upload Receipt / Bill Image",
}: ReceiptUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File) {
    setError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("folder", folder);
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Upload failed.");
      } else {
        onChange(data.url);
      }
    } catch {
      setError("Network error during upload.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
        {label}
      </label>
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
          <div className="flex min-w-0 items-center gap-2 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <a
              href={value}
              target="_blank"
              rel="noreferrer"
              className="truncate underline"
            >
              Receipt uploaded — view file
            </a>
          </div>
          <button
            type="button"
            onClick={() => onChange("")}
            className="rounded p-1 text-slate-500 hover:bg-white/60 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3 py-2.5 text-xs font-medium text-slate-600 transition hover:border-indigo-400 hover:bg-indigo-50/30 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-300">
          {uploading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              <span>Uploading receipt...</span>
            </>
          ) : (
            <>
              <Upload className="h-4 w-4 text-indigo-500" />
              <span>Choose JPG, PNG, WebP, or PDF (max 5 MB)</span>
            </>
          )}
          <input
            type="file"
            accept="image/*,application/pdf"
            disabled={uploading}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
          />
        </label>
      )}
      {error ? <p className="mt-1 text-xs text-rose-600">{error}</p> : null}
    </div>
  );
}
