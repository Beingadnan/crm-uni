"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { imageSrc, IMAGE_MAX } from "@/lib/outreachImage";

/** Uploads one JPG or PNG and hands back its stored path. The template form saves the path. */
export function ImagePicker({ value, onChange, disabled, hint }: { value: string | null; onChange: (path: string | null) => void; disabled?: boolean; hint: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const src = imageSrc(value);

  async function upload(file: File) {
    if (file.size > IMAGE_MAX) return toast.error("Pictures can be up to 4 MB");
    if (!/^image\/(jpeg|png)$/.test(file.type)) return toast.error("Upload a JPG or PNG picture");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/outreach/image", { method: "POST", body: fd });
      const body = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
      if (!res.ok || !body.path) throw new Error(body.error ?? "Upload failed. Try again.");
      onChange(body.path);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed. Try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Picture (optional)</span>
      {src ? (
        <div className="flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- uploaded picture, sizes vary */}
          <img src={src} alt="Picture attached to this template" className="h-24 w-36 rounded-lg border object-cover" />
          <div className="flex flex-col gap-1">
            <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()} disabled={disabled || busy}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />} Replace
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)} disabled={disabled || busy}>
              <X className="size-4" aria-hidden /> Remove
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={disabled || busy}
          className="flex items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-sm text-muted-foreground transition-colors hover:border-primary hover:bg-primary/5 hover:text-foreground focus-visible:outline-2 disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
          {busy ? "Uploading…" : "Upload a JPG or PNG (up to 4 MB)"}
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose a picture"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
