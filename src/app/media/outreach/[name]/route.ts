import { get } from "@vercel/blob";
import { pathFromName } from "@/lib/outreachImage";

export const runtime = "nodejs";

/**
 * Public on purpose: email apps and WhatsApp fetch campaign pictures without signing in.
 * Only files under outreach/ with random names can be read here; student documents live elsewhere and stay private.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const path = pathFromName((await ctx.params).name);
  if (!path) return new Response("Not found", { status: 404 });
  const file = await get(path, { access: "private" }).catch(() => null);
  if (!file || !file.stream) return new Response("Not found", { status: 404 });
  return new Response(file.stream, {
    headers: {
      "Content-Type": path.endsWith(".png") ? "image/png" : "image/jpeg",
      // Names never change (random suffix), so the picture can be cached for a long time.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
