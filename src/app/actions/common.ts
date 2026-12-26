import type { DB } from "@/db";
import { auditLog } from "@/db/schema";
import { ActionError } from "@/lib/leadActions";
import type { Actor } from "@/lib/permissions";

/** `next`: a lead to open after this one (the call queue). */
export type ActionState = { error?: string; ok?: string; at?: number; next?: { id: string; name: string } } | null;

export async function run(fn: () => Promise<string | void>): Promise<ActionState> {
  try {
    const ok = await fn();
    return { ok: ok || "Saved", at: Date.now() };
  } catch (e) {
    if (e instanceof ActionError) return { error: e.message, at: Date.now() };
    if (e && typeof e === "object" && "digest" in e) throw e; // redirects
    console.error("[crm action]", e instanceof Error ? e.message : e);
    return { error: "Something went wrong. Try again.", at: Date.now() };
  }
}

export async function audit(db: DB, me: Actor, action: string, entity: string, entityId: string | null, data: Record<string, unknown> = {}) {
  await db.insert(auditLog).values({ actorId: me.id, action, entity, entityId, data });
}

export const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
