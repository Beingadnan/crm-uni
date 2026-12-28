import { put } from "@vercel/blob";
import { canSendCampaigns } from "@/lib/outreach";
import { IMAGE_MAX, sniffImage } from "@/lib/outreachImage";
import { getSessionState } from "@/lib/server/session";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Uploads a campaign picture. Only people who can make campaigns. Returns the stored path for the template form. */
export async function POST(req: Request) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return json(503, { error: "File storage isn't connected yet" });
  const state = await getSessionState();
  if (state.kind !== "member") return json(401, { error: "Sign in again" });
  if (!canSendCampaigns(state.me)) return json(403, { error: "Your role can't make campaigns" });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > IMAGE_MAX + 64 * 1024) return json(413, { error: "Pictures can be up to 4 MB" });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return json(400, { error: "Choose a picture" });
  if (file.size > IMAGE_MAX) return json(413, { error: "Pictures can be up to 4 MB" });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) return json(415, { error: "Upload a JPG or PNG picture" });
  const blob = await put(`outreach/${crypto.randomUUID()}.${kind.ext}`, Buffer.from(bytes), { access: "private", contentType: kind.mime, addRandomSuffix: true });
  return json(200, { path: blob.pathname });
}
