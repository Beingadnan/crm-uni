import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import type { DB } from "../../db/index.ts";
import { partners } from "../../db/schema.ts";
import type { Actor } from "../permissions.ts";

/** The signed-in partner, or away to where they belong. */
export async function portalPartner(db: DB, me: Actor) {
  if (me.role !== "partner") redirect("/");
  if (!me.partnerId) redirect("/no-access");
  const [p] = await db.select().from(partners).where(eq(partners.id, me.partnerId));
  if (!p) redirect("/no-access");
  return p;
}

