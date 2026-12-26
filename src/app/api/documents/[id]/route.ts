import { del, get, put } from "@vercel/blob";
import { and, eq } from "drizzle-orm";
import { documentVersions, leadDocuments } from "@/db/schema";
import { recordUpload } from "@/lib/admissions";
import { ActionError, getLeadFor } from "@/lib/leadActions";
import { can } from "@/lib/permissions";
import { getSessionState } from "@/lib/server/session";

export const runtime = "nodejs";

const MAX = 4 * 1024 * 1024; // Vercel functions accept bodies up to about 4.5 MB
const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Trust the file's first bytes, not its name or the browser's type. */
function sniff(b: Uint8Array): { mime: string; ext: string } | null {
  const s = (i: number, str: string) => [...str].every((c, j) => b[i + j] === c.charCodeAt(0));
  if (s(0, "%PDF-")) return { mime: "application/pdf", ext: "pdf" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && s(1, "PNG")) return { mime: "image/png", ext: "png" };
  if (s(0, "RIFF") && s(8, "WEBP")) return { mime: "image/webp", ext: "webp" };
  return null;
}

async function load(id: string) {
  const state = await getSessionState();
  if (state.kind !== "member") return { error: json(401, { error: "Sign in again" }) } as const;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: json(404, { error: "Not found" }) } as const;
  const { me, db } = state;
  const [doc] = await db.select().from(leadDocuments).where(eq(leadDocuments.id, id));
  if (!doc) return { error: json(404, { error: "Not found" }) } as const;
  try {
    await getLeadFor(db, me, doc.leadId); // only people who may see the student may see their files
  } catch (e) {
    if (e instanceof ActionError) return { error: json(404, { error: "Not found" }) } as const;
    throw e;
  }
  return { me, db, doc } as const;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const r = await load((await ctx.params).id);
  if ("error" in r) return r.error;
  // ?v=<version id> opens an earlier file of the same document (same permission check).
  const v = new URL(req.url).searchParams.get("v");
  let src: { blobPath: string | null; fileName: string | null; mime: string | null } = r.doc;
  if (v) {
    if (!/^[0-9a-f-]{36}$/i.test(v)) return json(404, { error: "File not found" });
    const [old] = await r.db.select().from(documentVersions).where(and(eq(documentVersions.id, v), eq(documentVersions.documentId, r.doc.id)));
    if (!old) return json(404, { error: "File not found" });
    src = old;
  }
  if (!src.blobPath) return json(404, { error: "No file uploaded" });
  const file = await get(src.blobPath, { access: "private" });
  if (!file || !file.stream) return json(404, { error: "File not found" });
  const name = (src.fileName ?? "document").replace(/[^\w.\- ]+/g, "_").slice(0, 120);
  return new Response(file.stream, {
    headers: {
      "Content-Type": src.mime ?? "application/octet-stream",
      "Content-Disposition": `inline; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return json(503, { error: "File storage isn't connected yet" });
  const r = await load((await ctx.params).id);
  if ("error" in r) return r.error;
  if (!can(r.me, "leads.edit")) return json(403, { error: "Your role can't upload documents" });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX + 64 * 1024) return json(413, { error: "Files can be up to 4 MB" });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return json(400, { error: "Choose a file" });
  if (file.size > MAX) return json(413, { error: "Files can be up to 4 MB" });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniff(bytes);
  if (!kind) return json(415, { error: "Upload a PDF, JPG, PNG or WebP" });
  const path = `leads/${r.doc.leadId}/${r.doc.id}.${kind.ext}`;
  const blob = await put(path, Buffer.from(bytes), { access: "private", contentType: kind.mime, addRandomSuffix: true });
  const fileName = file.name.replace(/[\u0000-\u001f]/g, "").slice(0, 120) || `document.${kind.ext}`;
  try {
    const { previous } = await recordUpload(r.db, r.me, r.doc.id, { blobPath: blob.pathname, fileName, mime: kind.mime, size: file.size });
    if (previous && previous !== blob.pathname) await del(previous).catch(() => undefined);
  } catch (e) {
    await del(blob.pathname).catch(() => undefined);
    if (e instanceof ActionError) return json(400, { error: e.message });
    throw e;
  }
  return json(200, { ok: true });
}
